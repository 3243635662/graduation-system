<script setup lang="ts">
/**
 * 我的志愿 /selection/preference
 *
 * 双向选择 P2：学生填报 1~3 个不同课题志愿；少于 3 个志愿须风险知情确认；
 * 截止后自动锁定；开放期内可调整与撤回；每次提交、撤回、解锁均留存历史。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime } from '@/lib/format'
import {
  PREFERENCE_EVENT_LABEL,
  PREFERENCE_STATUS_LABEL,
  getMyPreference,
  submitMyPreference,
  withdrawMyPreference,
} from '@/services/api/selection.api'
import { listTopics } from '@/services/api/topics.api'
import type { MyPreferenceOverview, TopicListItem } from '@graduation/shared'
import { ArrowDownIcon, ArrowUpIcon, SendIcon, Trash2Icon } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'

const { submitting, submit: runAction } = useSubmitAction()

const loading = ref(true)
const loadError = ref('')
const overview = ref<MyPreferenceOverview | null>(null)
const topics = ref<TopicListItem[]>([])
const slots = ref<Array<string | null>>([null, null, null])
const riskAcknowledged = ref(false)

const chosenTopics = computed(() => slots.value.filter((id): id is string => Boolean(id)))

function availableForSlot(index: number) {
  const others = chosenTopics.value.filter((id) => id !== slots.value[index])
  return topics.value.filter((topic) => topic.status === 'PUBLISHED' && !others.includes(topic.id))
}

const topicLabelMap = computed(() => {
  const map = new Map<string, string>()
  for (const topic of topics.value) map.set(topic.id, `${topic.code} · ${topic.title}`)
  return map
})

function syncFromOverview(data: MyPreferenceOverview): void {
  overview.value = data
  const nextSlots: Array<string | null> = [null, null, null]
  data.preference?.items.forEach((item) => {
    if (item.priority >= 1 && item.priority <= 3) nextSlots[item.priority - 1] = item.topicId
  })
  slots.value = nextSlots
  riskAcknowledged.value =
    data.preference?.riskAcknowledgedAt !== null &&
    data.preference?.riskAcknowledgedAt !== undefined
}

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    const data = await getMyPreference()
    syncFromOverview(data)
    const topicsResult = await listTopics({
      batchId: data.round.batchId,
      status: 'PUBLISHED',
      page: 1,
      pageSize: 200,
    })
    topics.value = topicsResult.list
  } catch (error) {
    loadError.value =
      error instanceof Error ? error.message : '暂无可填报的双向选择轮次或未参与本轮双向选择'
  } finally {
    loading.value = false
  }
}

onMounted(load)

function moveSlot(index: number, delta: number): void {
  const target = index + delta
  if (target < 0 || target >= 3) return
  const next = [...slots.value]
  const temp = next[index]!
  next[index] = next[target]!
  next[target] = temp
  slots.value = next
}

function removeSlot(index: number): void {
  const next = [...slots.value]
  next[index] = null
  slots.value = next
}

async function submitForm(): Promise<void> {
  if (!overview.value) return
  const items = slots.value
    .map((topicId, index) => ({ topicId, priority: index + 1 }))
    .filter((item): item is { topicId: string; priority: number } => Boolean(item.topicId))

  // 紧凑排列优先级 1..N
  items.forEach((item, index) => {
    item.priority = index + 1
  })

  await runAction(
    async () => {
      const updated = await submitMyPreference({
        roundId: overview.value!.round.id,
        items,
        riskAcknowledged: items.length < 3 ? riskAcknowledged.value : false,
        expectedVersion: overview.value?.preference?.version,
      })
      syncFromOverview(updated)
    },
    { success: '志愿已提交并保存快照' },
  )
}

async function withdrawForm(): Promise<void> {
  if (!overview.value) return
  await runAction(
    async () => {
      const updated = await withdrawMyPreference(overview.value!.round.id)
      syncFromOverview(updated)
    },
    { success: '已撤回志愿，可在开放期内重新填报' },
  )
}

const historyColumns: DataTableColumn[] = [
  { key: 'version', title: '版本', width: '10%', align: 'center' },
  { key: 'eventType', title: '事件', width: '16%' },
  { key: 'preferenceCount', title: '志愿数', width: '10%', align: 'center' },
  { key: 'reason', title: '说明', width: '44%' },
  { key: 'createdAt', title: '时间', width: '20%' },
]
</script>

<template>
  <BasicPage
    title="我的志愿"
    description="填报 1～3 个不同课题志愿并按优先级排序；少于 3 个志愿须勾选风险知情确认。"
  >
    <template #actions>
      <RefreshButton :disabled="loading" :loading="loading" @click="load" />
    </template>

    <div v-if="loading" class="text-sm text-muted-foreground">加载中...</div>

    <div v-else-if="loadError" class="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
      {{ loadError }}
    </div>

    <div v-else-if="overview" class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div class="flex flex-wrap items-center gap-3">
          <span class="text-base font-semibold">
            {{ overview.round.batchName }} · 第 {{ overview.round.roundNo }} 轮
          </span>
          <StatusBadge
            :label="overview.isLocked ? '已锁定' : '填报开放中'"
            :tone="overview.isLocked ? 'neutral' : 'success'"
            size="sm"
          />
          <StatusBadge
            v-if="overview.preference"
            :label="PREFERENCE_STATUS_LABEL[overview.preference.status]"
            :tone="overview.preference.status === 'SUBMITTED' ? 'info' : 'neutral'"
            size="sm"
          />
        </div>
        <div class="text-xs text-muted-foreground">
          志愿截止：{{ formatDateTime(overview.round.preferenceEndAt) }}；当前有效截止：
          {{ formatDateTime(overview.effectiveDeadline) }}
        </div>
      </div>

      <div class="rounded-lg border bg-card p-4">
        <div class="mb-3 flex items-center justify-between">
          <h2 class="text-sm font-semibold">志愿优先级（第一志愿优先）</h2>
          <span class="text-xs text-muted-foreground"
            >已选 {{ chosenTopics.length }} / 3 个志愿</span
          >
        </div>

        <div class="flex flex-col gap-3">
          <div
            v-for="(slot, index) in slots"
            :key="index"
            class="flex flex-wrap items-center gap-2"
          >
            <span class="w-20 shrink-0 text-sm font-medium">第 {{ index + 1 }} 志愿</span>
            <Select
              :model-value="slot ?? ''"
              :disabled="overview.isLocked"
              @update:model-value="slots[index] = String($event || '') || null"
            >
              <SelectTrigger class="min-w-64 flex-1">
                <SelectValue placeholder="选择课题（仅显示本批次已发布课题）" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-if="slot" :value="slot">
                  {{ topicLabelMap.get(slot) ?? slot }}
                </SelectItem>
                <SelectItem
                  v-for="topic in availableForSlot(index)"
                  :key="topic.id"
                  :value="topic.id"
                >
                  {{ topic.code }} · {{ topic.title }}（{{ topic.teacherName }}）
                </SelectItem>
              </SelectContent>
            </Select>
            <div class="flex items-center gap-1">
              <Button
                variant="outline"
                size="xs"
                :disabled="overview.isLocked || index === 0"
                @click="moveSlot(index, -1)"
              >
                <ArrowUpIcon />
              </Button>
              <Button
                variant="outline"
                size="xs"
                :disabled="overview.isLocked || index === 2"
                @click="moveSlot(index, 1)"
              >
                <ArrowDownIcon />
              </Button>
              <Button
                variant="outline"
                size="xs"
                :disabled="overview.isLocked || !slot"
                @click="removeSlot(index)"
              >
                <Trash2Icon />
              </Button>
            </div>
          </div>
        </div>

        <div
          v-if="chosenTopics.length > 0 && chosenTopics.length < 3"
          class="mt-4 rounded-md bg-muted/50 p-3"
        >
          <label class="flex items-start gap-2 text-sm">
            <Checkbox
              :model-value="riskAcknowledged"
              :disabled="overview.isLocked"
              @update:model-value="riskAcknowledged = Boolean($event)"
            />
            <span>
              我已知晓：仅填报
              {{ chosenTopics.length }}
              个志愿时，若未被拟接收或未被匹配，后续可能需要参加院系协调或调剂。
            </span>
          </label>
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span v-if="chosenTopics.length === 0" class="text-xs text-muted-foreground">
            请选择至少 1 个课题后提交；0 个志愿不能提交。
          </span>
          <div class="flex items-center gap-2">
            <Button
              v-if="overview.preference && overview.preference.status !== 'WITHDRAWN'"
              variant="outline"
              :disabled="overview.isLocked || submitting"
              @click="withdrawForm"
            >
              撤回志愿
            </Button>
            <Button
              :disabled="
                overview.isLocked ||
                submitting ||
                chosenTopics.length === 0 ||
                (chosenTopics.length < 3 && !riskAcknowledged)
              "
              @click="submitForm"
            >
              <SendIcon data-icon="inline-start" />
              提交志愿
            </Button>
          </div>
        </div>
      </div>

      <div class="rounded-lg border bg-card p-4">
        <h2 class="mb-3 text-sm font-semibold">提交与变更记录</h2>
        <DataTable
          :columns="historyColumns"
          :rows="overview.history"
          :loading="false"
          empty-title="暂无提交记录"
        >
          <template #cell-eventType="{ row }">
            {{ PREFERENCE_EVENT_LABEL[row.eventType] ?? row.eventType }}
          </template>
          <template #cell-reason="{ row }">
            <span class="text-muted-foreground">
              {{ row.reason ?? (row.riskAcknowledgedAt ? '已确认风险知情' : '-') }}
            </span>
          </template>
          <template #cell-createdAt="{ row }">
            <span class="text-muted-foreground">{{ formatDateTime(row.createdAt) }}</span>
          </template>
        </DataTable>
      </div>
    </div>
  </BasicPage>
</template>
