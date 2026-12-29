<script setup lang="ts">
/**
 * 申请与拟接收 /selection/applications
 *
 * 双向选择 P3：教师仅查看本人课题收到的申请，选择愿意指导的学生并排序；
 * 调整自动保存（防抖 + revision CAS），无单独提交按钮，允许保存空名单；
 * 到达截止时间自动锁定最后保存的名单。
 */
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatDateTime } from '@/lib/format'
import {
  listTeacherApplications,
  listTopicPriorities,
  saveTeacherShortlist,
  saveTopicPriorities,
} from '@/services/api/selection.api'
import type { TopicPriorityView } from '@graduation/shared'
import type { TopicApplicantDto, TopicShortlistView } from '@graduation/shared'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'

type SaveState = 'UNTOUCHED' | 'SAVED' | 'DIRTY' | 'SAVING' | 'ERROR'

const loading = ref(true)
const loadError = ref('')
const overview = ref<Awaited<ReturnType<typeof listTeacherApplications>> | null>(null)
const selectedTopicId = ref('')
const nowTick = ref(Date.now())

const drafts = ref<Record<string, string[]>>({})
const revisions = ref<Record<number | string, number>>({})
const savedStates = ref<Record<string, SaveState>>({})
const savedAtMap = ref<Record<string, string>>({})
const errorMessages = ref<Record<string, string>>({})

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const inFlight = new Map<string, Promise<void>>()

let tickTimer: ReturnType<typeof setInterval> | undefined

const isLocked = computed(() => {
  if (!overview.value?.round) return false
  return nowTick.value >= new Date(overview.value.round.teacherEndAt).getTime()
})

const canEdit = computed(() => Boolean(overview.value?.stageOpen) && !isLocked.value)

const selectedTopic = computed<TopicShortlistView | undefined>(() =>
  overview.value?.topics.find((topic) => topic.topicId === selectedTopicId.value),
)

const selectedShortlistIds = computed(() =>
  selectedTopicId.value ? (drafts.value[selectedTopicId.value] ?? []) : [],
)

const applicantMap = computed(() => {
  const map = new Map<string, TopicApplicantDto>()
  for (const topic of overview.value?.topics ?? []) {
    for (const applicant of topic.applicants) map.set(applicant.batchStudentId, applicant)
  }
  return map
})

function statusLabel(topic: TopicShortlistView): string {
  const state = savedStates.value[topic.topicId]
  if (isLocked.value) return '已锁定'
  switch (state) {
    case 'UNTOUCHED':
      return '尚未保存'
    case 'SAVING':
      return '自动保存中'
    case 'DIRTY':
      return '待保存更改'
    case 'ERROR':
      return '保存失败'
    default:
      return '已保存'
  }
}

function statusTone(topic: TopicShortlistView): 'success' | 'warning' | 'danger' | 'neutral' {
  const state = savedStates.value[topic.topicId]
  if (isLocked.value) return 'neutral'
  if (state === 'SAVED') return 'success'
  if (state === 'ERROR') return 'danger'
  if (state === 'UNTOUCHED') return 'neutral'
  return 'warning'
}

function syncOverview(data: Awaited<ReturnType<typeof listTeacherApplications>>): void {
  overview.value = data
  const nextDrafts: Record<string, string[]> = {}
  const nextRevisions: Record<string, number> = {}
  const nextStates: Record<string, SaveState> = {}
  const nextSavedAt: Record<string, string> = {}

  for (const topic of data.topics) {
    nextDrafts[topic.topicId] = topic.shortlist
      ? topic.shortlist.items.map((item) => item.batchStudentId)
      : []
    if (topic.shortlist) {
      nextRevisions[topic.topicId] = topic.shortlist.revision
      nextSavedAt[topic.topicId] = topic.shortlist.savedAt
      nextStates[topic.topicId] = 'SAVED'
    } else {
      nextStates[topic.topicId] = 'UNTOUCHED'
    }
  }

  drafts.value = nextDrafts
  revisions.value = nextRevisions
  savedStates.value = nextStates
  savedAtMap.value = nextSavedAt
  errorMessages.value = {}
}

async function load(): Promise<void> {
  clearAllTimers()
  loading.value = true
  loadError.value = ''
  try {
    const data = await listTeacherApplications()
    syncOverview(data)
    if (
      !selectedTopicId.value ||
      !data.topics.some((topic) => topic.topicId === selectedTopicId.value)
    ) {
      selectedTopicId.value = data.topics[0]?.topicId ?? ''
    }
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '加载申请列表失败'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void load()
  tickTimer = setInterval(() => {
    nowTick.value = Date.now()
  }, 10_000)
})

onBeforeUnmount(() => {
  clearAllTimers()
})

function clearAllTimers(): void {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  if (tickTimer !== undefined) clearInterval(tickTimer)
}

function scheduleSave(topicId: string): void {
  if (!canEdit.value) return
  savedStates.value[topicId] = 'DIRTY'
  const existing = timers.get(topicId)
  if (existing) clearTimeout(existing)
  timers.set(
    topicId,
    setTimeout(() => {
      void runSave(topicId)
    }, 700),
  )
}

async function runSave(topicId: string): Promise<void> {
  if (timers.has(topicId)) {
    clearTimeout(timers.get(topicId)!)
    timers.delete(topicId)
  }
  if (!canEdit.value || !overview.value?.round) return

  const inFlightPromise = inFlight.get(topicId)
  if (inFlightPromise) {
    await inFlightPromise
  }

  const ids = drafts.value[topicId] ?? []
  const snapshot = [...ids]
  savedStates.value[topicId] = 'SAVING'

  const promise = (async () => {
    try {
      const saved = await saveTeacherShortlist(topicId, {
        roundId: overview.value!.round!.id,
        rankItems: snapshot.map((batchStudentId, index) => ({ batchStudentId, rank: index + 1 })),
        expectedRevision: revisions.value[topicId],
      })

      revisions.value[topicId] = saved.revision
      savedAtMap.value[topicId] = saved.savedAt
      errorMessages.value[topicId] = ''

      const currentIds = drafts.value[topicId] ?? []
      if (currentIds.join(',') === snapshot.join(',')) {
        savedStates.value[topicId] = 'SAVED'
      } else {
        scheduleSave(topicId)
      }
    } catch (error) {
      savedStates.value[topicId] = 'ERROR'
      const message = error instanceof Error ? error.message : '自动保存失败'
      errorMessages.value[topicId] = message
    }
  })()

  inFlight.set(topicId, promise)
  await promise
  inFlight.delete(topicId)
}

async function retrySave(topicId: string): Promise<void> {
  if (errorMessages.value[topicId]?.includes('已被其他')) {
    toast.error('版本冲突，请点击「重新加载」合并最新名单')
    return
  }
  await runSave(topicId)
}

async function reloadTopic(): Promise<void> {
  await load()
}

async function switchTopic(topicId: string): Promise<void> {
  if (topicId === selectedTopicId.value) return
  const prevId = selectedTopicId.value
  if (prevId && savedStates.value[prevId] === 'DIRTY') {
    await runSave(prevId)
  }
  selectedTopicId.value = topicId
}

function addStudent(batchStudentId: string): void {
  if (!selectedTopicId.value || !canEdit.value) return
  const current = drafts.value[selectedTopicId.value] ?? []
  if (current.includes(batchStudentId)) return
  drafts.value[selectedTopicId.value] = [...current, batchStudentId]
  scheduleSave(selectedTopicId.value)
}

function removeStudent(index: number): void {
  if (!selectedTopicId.value || !canEdit.value) return
  const next = [...(drafts.value[selectedTopicId.value] ?? [])]
  next.splice(index, 1)
  drafts.value[selectedTopicId.value] = next
  scheduleSave(selectedTopicId.value)
}

function moveStudent(index: number, delta: number): void {
  if (!selectedTopicId.value || !canEdit.value) return
  const next = [...(drafts.value[selectedTopicId.value] ?? [])]
  const target = index + delta
  if (target < 0 || target >= next.length) return
  const temp = next[index]!
  next[index] = next[target]!
  next[target] = temp
  drafts.value[selectedTopicId.value] = next
  scheduleSave(selectedTopicId.value)
}

function clearShortlist(): void {
  if (!selectedTopicId.value || !canEdit.value) return
  drafts.value[selectedTopicId.value] = []
  scheduleSave(selectedTopicId.value)
}
// ——————————————————————————————————————————————
// 教师跨课题优先级（D1 方案 A）
// ——————————————————————————————————————————————

const priorityOpen = ref(false)
const priorityItems = ref<TopicPriorityView[]>([])
const prioritySaving = ref(false)

async function openPriorities(): Promise<void> {
  const data = await listTopicPriorities()
  priorityItems.value = data.items
  priorityOpen.value = true
}

async function movePriority(index: number, delta: number): Promise<void> {
  const target = index + delta
  if (target < 0 || target >= priorityItems.value.length) return
  const next = [...priorityItems.value]
  const tmp = next[index]!
  next[index] = next[target]!
  next[target] = tmp
  priorityItems.value = next

  if (!overview.value?.round || prioritySaving.value) return
  prioritySaving.value = true
  try {
    const saved = await saveTopicPriorities({
      roundId: overview.value.round.id,
      items: next.map((item, i) => ({ topicId: item.topicId, priority: i + 1 })),
    })
    priorityItems.value = saved.items
    toast.success('课题优先级已保存')
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '课题优先级保存失败')
  } finally {
    prioritySaving.value = false
  }
}
</script>

<template>
  <BasicPage
    title="申请与拟接收"
    description="仅处理申请本人课题的学生，勾选愿意指导的学生并排序；名单自动保存，无需点击提交。"
  >
    <template #actions>
      <Button
        v-if="overview && overview.topics.length > 1"
        variant="outline"
        size="sm"
        @click="openPriorities"
      >
        课题优先级
      </Button>
      <RefreshButton :disabled="loading" :loading="loading" @click="load" />
    </template>

    <div v-if="loading" class="text-sm text-muted-foreground">加载中...</div>

    <div v-else-if="loadError" class="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
      {{ loadError }}
    </div>

    <div v-else-if="overview" class="flex flex-col gap-4">
      <div class="rounded-lg border bg-card p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="font-semibold">
              {{
                overview.round
                  ? `${overview.round.batchName} · 第 ${overview.round.roundNo} 轮`
                  : '暂无选择轮次'
              }}
            </span>
            <StatusBadge
              :label="
                isLocked ? '已截止锁定' : overview.stageOpen ? '拟接收开放中' : '等待志愿截止'
              "
              :tone="isLocked ? 'neutral' : overview.stageOpen ? 'success' : 'warning'"
              size="sm"
            />
          </div>
          <span v-if="overview.round" class="text-xs text-muted-foreground">
            处理窗口：{{ formatDateTime(overview.round.teacherStartAt) }} 至
            {{ formatDateTime(overview.round.teacherEndAt) }}
          </span>
        </div>
        <p v-if="!overview.stageOpen" class="mt-2 text-xs text-muted-foreground">
          学生志愿截止后教师方可进入拟接收筛选阶段，当前可查看课题列表。
        </p>
        <p v-else-if="isLocked" class="mt-2 text-xs text-muted-foreground">
          已到达截止时间，系统已锁定最后保存的名单，后续调整仅可由院系协调处理。
        </p>
      </div>

      <div
        v-if="overview.topics.length === 0"
        class="rounded-lg border bg-card p-6 text-sm text-muted-foreground"
      >
        你在本批次暂无已发布的课题。
      </div>

      <div v-else class="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div class="flex flex-col gap-2">
          <button
            v-for="topic in overview.topics"
            :key="topic.topicId"
            type="button"
            class="rounded-lg border bg-card p-3 text-left transition hover:bg-accent/50"
            :class="selectedTopicId === topic.topicId ? 'border-primary ring-1 ring-primary' : ''"
            @click="switchTopic(topic.topicId)"
          >
            <div class="text-xs text-muted-foreground">{{ topic.topicCode }}</div>
            <div class="mt-1 line-clamp-2 text-sm font-medium">{{ topic.topicTitle }}</div>
            <div class="mt-2 flex items-center justify-between">
              <StatusBadge :label="statusLabel(topic)" :tone="statusTone(topic)" size="sm" />
              <span class="text-xs text-muted-foreground">
                申请 {{ topic.applicants.length }} / 拟收 {{ drafts[topic.topicId]?.length ?? 0 }}
              </span>
            </div>
          </button>
        </div>

        <div v-if="selectedTopic" class="flex flex-col gap-4">
          <div
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-3"
          >
            <div class="text-sm">
              <span class="font-medium">{{ selectedTopic.topicCode }}</span>
              <span class="ml-2">{{ selectedTopic.topicTitle }}</span>
            </div>
            <div class="flex items-center gap-3 text-xs text-muted-foreground">
              <template v-if="savedStates[selectedTopic.topicId] === 'SAVING'">
                自动保存中...
              </template>
              <template v-else-if="savedStates[selectedTopic.topicId] === 'SAVED'">
                <CheckIcon class="size-3.5 text-emerald-600" />
                已保存 {{ formatDateTime(savedAtMap[selectedTopic.topicId]) }}（v{{
                  revisions[selectedTopic.topicId]
                }}）
              </template>
              <template v-else-if="savedStates[selectedTopic.topicId] === 'UNTOUCHED'">
                尚未保存（清空后仍会自动保存为空名单）
              </template>
              <template v-else-if="savedStates[selectedTopic.topicId] === 'DIRTY'">
                即将自动保存...
              </template>
            </div>
          </div>

          <div
            v-if="savedStates[selectedTopic.topicId] === 'ERROR'"
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <span class="text-destructive">
              自动保存失败：{{ errorMessages[selectedTopic.topicId] }}
            </span>
            <div class="flex gap-2">
              <Button size="xs" variant="outline" @click="retrySave(selectedTopic.topicId)">
                重试保存
              </Button>
              <Button size="xs" variant="outline" @click="reloadTopic()">
                <RefreshCwIcon data-icon="inline-start" />
                重新加载
              </Button>
            </div>
          </div>

          <div class="grid gap-4 xl:grid-cols-2">
            <!-- 申请学生池 -->
            <div class="rounded-lg border bg-card p-4">
              <h2 class="mb-3 text-sm font-semibold">
                申请本课题的学生（{{ selectedTopic.applicants.length }}）
              </h2>
              <div class="divide-y rounded-md border">
                <div
                  v-for="applicant in selectedTopic.applicants"
                  :key="applicant.batchStudentId"
                  class="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <div>
                    <div class="font-medium">{{ applicant.realName }}</div>
                    <div class="text-xs text-muted-foreground">
                      {{ applicant.studentNo }} · 学生第 {{ applicant.priority }} 志愿
                    </div>
                  </div>
                  <Button
                    v-if="!selectedShortlistIds.includes(applicant.batchStudentId)"
                    size="xs"
                    variant="outline"
                    :disabled="!canEdit"
                    @click="addStudent(applicant.batchStudentId)"
                  >
                    <PlusIcon data-icon="inline-start" />
                    加入
                  </Button>
                  <span v-else class="text-xs text-muted-foreground">已加入</span>
                </div>
                <div
                  v-if="selectedTopic.applicants.length === 0"
                  class="p-4 text-center text-xs text-muted-foreground"
                >
                  {{ overview.stageOpen ? '暂无学生申请本课题' : '申请名单在教师拟接收开始后展示' }}
                </div>
              </div>
            </div>

            <!-- 拟接收排序 -->
            <div class="rounded-lg border bg-card p-4">
              <div class="mb-3 flex items-center justify-between">
                <h2 class="text-sm font-semibold">
                  拟接收名单（{{ selectedShortlistIds.length }} 人）
                </h2>
                <Button
                  v-if="selectedShortlistIds.length > 0"
                  size="xs"
                  variant="outline"
                  :disabled="!canEdit"
                  @click="clearShortlist"
                >
                  清空名单
                </Button>
              </div>
              <div class="divide-y rounded-md border">
                <div
                  v-for="(batchStudentId, index) in selectedShortlistIds"
                  :key="batchStudentId"
                  class="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <div>
                    <span class="mr-2 font-semibold text-primary">#{{ index + 1 }}</span>
                    <span class="font-medium">
                      {{ applicantMap.get(batchStudentId)?.realName ?? batchStudentId }}
                    </span>
                    <span class="ml-2 text-xs text-muted-foreground">
                      {{ applicantMap.get(batchStudentId)?.studentNo }}
                    </span>
                  </div>
                  <div class="flex items-center gap-1">
                    <Button
                      size="xs"
                      variant="outline"
                      :disabled="!canEdit || index === 0"
                      @click="moveStudent(index, -1)"
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      :disabled="!canEdit || index === selectedShortlistIds.length - 1"
                      @click="moveStudent(index, 1)"
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      :disabled="!canEdit"
                      @click="removeStudent(index)"
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                </div>
                <div
                  v-if="selectedShortlistIds.length === 0"
                  class="p-4 text-center text-xs text-muted-foreground"
                >
                  拟接收名单为空；不需要处理全部申请，也不会为未入选学生填写拒绝原因。
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <Dialog v-model:open="priorityOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>课题容量优先级</DialogTitle>
          <DialogDescription>
            当你剩余指导名额不足以覆盖多个课题时，系统优先为排序靠前的课题分配学生；课题内部仍按你的拟接收排序选人。
          </DialogDescription>
        </DialogHeader>
        <div class="divide-y rounded-md border">
          <div
            v-for="(item, index) in priorityItems"
            :key="item.topicId"
            class="flex items-center justify-between px-3 py-2 text-sm"
          >
            <div>
              <span class="mr-2 font-semibold text-primary">{{ index + 1 }}</span>
              <span class="text-muted-foreground">{{ item.topicCode }}</span>
              <span class="ml-2 font-medium">{{ item.topicTitle }}</span>
            </div>
            <div class="flex gap-1">
              <Button
                size="xs"
                variant="outline"
                :disabled="index === 0 || prioritySaving"
                @click="movePriority(index, -1)"
              >
                <ArrowUpIcon />
              </Button>
              <Button
                size="xs"
                variant="outline"
                :disabled="index === priorityItems.length - 1 || prioritySaving"
                @click="movePriority(index, 1)"
              >
                <ArrowDownIcon />
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
