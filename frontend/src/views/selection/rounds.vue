<script setup lang="ts">
/**
 * 轮次与参与范围 /selection/rounds
 *
 * 双向选择 P1：管理员显式配置本轮参与学生及选择模式（双向选择 / 线上自主选题），
 * 配置轮次阶段时间，并管理参与范围锁定与特殊解锁。
 * 不参加双选不代表退出毕业批次，因此不修改 BatchStudent.status。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import { listGraduationBatches, listBatchStudents } from '@/services/api/graduation-batches.api'
import {
  PARTICIPATION_MODE_LABEL,
  PREFERENCE_STATUS_LABEL,
  configureParticipations,
  createSelectionRound,
  getLatestMatch,
  runSelectionMatch,
  getSelectionRound,
  listRoundPreferences,
  listSelectionRounds,
  lockParticipations,
  unlockParticipations,
  unlockStudentPreference,
  updateSelectionRound,
} from '@/services/api/selection.api'
import type { GraduationBatchItem, BatchStudentItem } from '@/services/types/graduation-batch.type'
import type {
  AdminPreferenceItem,
  MatchOverview,
  CreateSelectionRoundInput,
  SelectionParticipationItem,
  SelectionParticipationMode,
  SelectionRoundDetail,
  SelectionRoundItem,
  SelectionRoundQuery,
} from '@graduation/shared'
import { PermissionCode } from '@graduation/shared'
import { CalendarClockIcon, LockIcon, PlusIcon, UnlockIcon, UsersIcon } from '@lucide/vue'
import { computed, ref } from 'vue'

type RoundFilters = Omit<SelectionRoundQuery, 'page' | 'pageSize'>

const { submitting: actionSubmitting, submit: runAction } = useSubmitAction()

const filters = (): RoundFilters => ({})
const {
  rows,
  total,
  page,
  pageSize,
  loading,
  error,
  refresh,
  refreshing,
  changePage,
  changePageSize,
} = useListQuery<SelectionRoundItem, RoundFilters>({
  fetcher: (params) => listSelectionRounds(params),
  filters,
})

const columns: DataTableColumn[] = [
  { key: 'batchName', title: '毕业批次', width: '20%' },
  { key: 'roundNo', title: '轮次', width: '8%', align: 'center' },
  { key: 'preferenceEndAt', title: '志愿截止', width: '16%' },
  { key: 'teacherEndAt', title: '教师名单截止', width: '16%' },
  { key: 'bidirectionalCount', title: '双选人数', width: '10%', align: 'center' },
  { key: 'selfSelectionCount', title: '自主选题人数', width: '12%', align: 'center' },
  { key: 'participationLockedAt', title: '参与范围', width: '10%', align: 'center' },
  { key: 'actions', title: '操作', width: '8%', align: 'center' },
]

// ——————————————————————————————————————————————
// 新建轮次
// ——————————————————————————————————————————————

const createOpen = ref(false)
const batches = ref<GraduationBatchItem[]>([])
const createForm = ref({
  batchId: '',
  preferenceStartAt: '',
  preferenceEndAt: '',
  teacherStartAt: '',
  teacherEndAt: '',
  selfSelectTeacherEndAt: '',
})

function toIso(localValue: string | null | undefined): string | null {
  if (!localValue) return null
  const date = new Date(localValue)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function isoOrNull(localValue: string | null | undefined): string | null {
  return toIso(localValue)
}

async function openCreate(): Promise<void> {
  const result = await listGraduationBatches({ page: 1, pageSize: 100 })
  batches.value = result.list
  createForm.value = {
    batchId: result.list[0]?.id ?? '',
    preferenceStartAt: '',
    preferenceEndAt: '',
    teacherStartAt: '',
    teacherEndAt: '',
    selfSelectTeacherEndAt: '',
  }
  createOpen.value = true
}

async function submitCreate(): Promise<void> {
  const form = createForm.value
  const payload: CreateSelectionRoundInput = {
    batchId: form.batchId,
    preferenceStartAt: toIso(form.preferenceStartAt) ?? '',
    preferenceEndAt: toIso(form.preferenceEndAt) ?? '',
    teacherStartAt: toIso(form.teacherStartAt) ?? '',
    teacherEndAt: toIso(form.teacherEndAt) ?? '',
    selfSelectTeacherEndAt: toIso(form.selfSelectTeacherEndAt),
  }

  await runAction(
    async () => {
      const created = await createSelectionRound(payload)
      createOpen.value = false
      await refresh()
      await openParticipations(created.id)
    },
    { success: '选择轮次已创建' },
  )
}

// ——————————————————————————————————————————————
// 参与范围配置
// ——————————————————————————————————————————————

const detail = ref<SelectionRoundDetail | null>(null)
const roster = ref<BatchStudentItem[]>([])
const selected = ref<Record<string, boolean>>({})
const modeByStudent = ref<Record<string, SelectionParticipationMode>>({})
const unlockOpen = ref(false)
const unlockReason = ref('')

const isLocked = computed(() => detail.value?.participationLockedAt !== null)
const managedStudents = computed(() =>
  roster.value.filter((item) => selected.value[item.id] === true),
)

async function loadRoster(batchId: string): Promise<void> {
  const result = await listBatchStudents(batchId, { page: 1, pageSize: 500 })
  roster.value = result.list.filter((item) => item.status === 'ACTIVE')
}

async function openParticipations(roundId: string): Promise<void> {
  const loaded = await getSelectionRound(roundId)
  detail.value = {
    ...loaded,
    preferenceStartAt: toLocalInput(loaded.preferenceStartAt),
    preferenceEndAt: toLocalInput(loaded.preferenceEndAt),
    teacherStartAt: toLocalInput(loaded.teacherStartAt),
    teacherEndAt: toLocalInput(loaded.teacherEndAt),
    selfSelectTeacherEndAt: toLocalInput(loaded.selfSelectTeacherEndAt),
    coordinationStartAt: toLocalInput(loaded.coordinationStartAt),
    publishDeadlineAt: toLocalInput(loaded.publishDeadlineAt),
  }
  await loadRoster(loaded.batchId)

  const configured = new Map<string, SelectionParticipationItem>(
    loaded.participations.map((item) => [item.batchStudentId, item]),
  )
  const nextSelected: Record<string, boolean> = {}
  const nextMode: Record<string, SelectionParticipationMode> = {}

  for (const student of roster.value) {
    const entry = configured.get(student.id)
    nextSelected[student.id] = Boolean(entry)
    nextMode[student.id] = entry?.mode ?? 'BIDIRECTIONAL'
  }

  selected.value = nextSelected
  modeByStudent.value = nextMode
}

async function submitParticipations(lock: boolean): Promise<void> {
  if (!detail.value) return

  const items = roster.value
    .filter((student) => selected.value[student.id] === true)
    .map((student) => ({
      batchStudentId: student.id,
      mode: modeByStudent.value[student.id] ?? 'BIDIRECTIONAL',
    }))

  await runAction(
    async () => {
      await configureParticipations(detail.value!.id, { items, lock })
      await refresh()
      await openParticipations(detail.value!.id)
    },
    { success: lock ? '参与范围已保存并锁定' : '参与范围已保存' },
  )
}

async function submitLock(): Promise<void> {
  if (!detail.value) return
  await runAction(
    async () => {
      await lockParticipations(detail.value!.id)
      await refresh()
      await openParticipations(detail.value!.id)
    },
    { success: '参与范围已锁定' },
  )
}

async function submitUnlock(): Promise<void> {
  if (!detail.value) return
  await runAction(
    async () => {
      await unlockParticipations(detail.value!.id, unlockReason.value.trim())
      unlockOpen.value = false
      unlockReason.value = ''
      await refresh()
      await openParticipations(detail.value!.id)
    },
    { success: '参与范围已解锁，操作已记录审计' },
  )
}

// ——————————————————————————————————————————————
// 志愿提交进度与特殊解锁（P2）
// ——————————————————————————————————————————————

const prefDialogOpen = ref(false)
const prefRoundId = ref('')
const prefList = ref<AdminPreferenceItem[]>([])
const prefUnlockTarget = ref<AdminPreferenceItem | null>(null)
const prefUnlockReason = ref('')

async function openPreferences(roundId: string): Promise<void> {
  prefRoundId.value = roundId
  prefList.value = await listRoundPreferences(roundId)
  prefDialogOpen.value = true
}

function preparePrefUnlock(item: AdminPreferenceItem): void {
  prefUnlockTarget.value = item
  prefUnlockReason.value = ''
}

async function submitPrefUnlock(): Promise<void> {
  if (!prefUnlockTarget.value || !prefUnlockReason.value.trim()) return
  await runAction(
    async () => {
      await unlockStudentPreference(prefUnlockTarget.value!.id, prefUnlockReason.value.trim())
      prefUnlockTarget.value = null
      prefUnlockReason.value = ''
      prefList.value = await listRoundPreferences(prefRoundId.value)
    },
    { success: '已解锁学生志愿并记录审计' },
  )
}

async function saveRoundTimes(): Promise<void> {
  if (!detail.value) return
  await runAction(
    async () => {
      await updateSelectionRound(detail.value!.id, {
        preferenceStartAt: isoOrNull(detail.value!.preferenceStartAt) ?? '',
        preferenceEndAt: isoOrNull(detail.value!.preferenceEndAt) ?? '',
        teacherStartAt: isoOrNull(detail.value!.teacherStartAt) ?? '',
        teacherEndAt: isoOrNull(detail.value!.teacherEndAt) ?? '',
        selfSelectTeacherEndAt: isoOrNull(detail.value!.selfSelectTeacherEndAt),
        coordinationStartAt: isoOrNull(detail.value!.coordinationStartAt),
        publishDeadlineAt: isoOrNull(detail.value!.publishDeadlineAt),
      })
      await refresh()
      await openParticipations(detail.value!.id)
    },
    { success: '轮次时间已更新' },
  )
}
const matchDialogOpen = ref(false)
const matchRoundId = ref('')
const matchOverview = ref<MatchOverview | null>(null)

const MATCH_OUTCOME_LABEL: Record<string, string> = {
  MATCHED: '建议匹配',
  UNMATCHED: '未匹配',
  CONFLICT: '需协调',
}

async function openMatch(roundId: string): Promise<void> {
  matchRoundId.value = roundId
  matchOverview.value = await getLatestMatch(roundId)
  matchDialogOpen.value = true
}

async function submitRunMatch(): Promise<void> {
  await runAction(
    async () => {
      await runSelectionMatch(matchRoundId.value)
      matchOverview.value = await getLatestMatch(matchRoundId.value)
    },
    { success: '匹配建议已生成（仅为建议，未建立正式分配）' },
  )
}
</script>

<template>
  <BasicPage
    title="轮次与参与范围"
    description="配置毕业批次的选择轮次时间，显式指定参加双向选择或线上自主选题的学生；参与范围锁定后仅可特殊解锁。"
  >
    <template #actions>
      <Button v-permission="PermissionCode.SELECTION_ROUND_MANAGE" size="sm" @click="openCreate">
        <PlusIcon data-icon="inline-start" />
        新建轮次
      </Button>
      <RefreshButton :disabled="loading" :loading="refreshing" @click="refresh" />
    </template>

    <div class="flex flex-col gap-4">
      <DataTable
        :columns="columns"
        :rows="rows"
        :total="total"
        :page="page"
        :page-size="pageSize"
        :loading="loading"
        :error="error"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-batchName="{ row }">
          <span class="font-medium">{{ row.batchName }}</span>
          <span class="ml-1 text-xs text-muted-foreground">{{ row.batchCode }}</span>
        </template>
        <template #cell-preferenceEndAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.preferenceEndAt) }}</span>
        </template>
        <template #cell-teacherEndAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.teacherEndAt) }}</span>
        </template>
        <template #cell-participationLockedAt="{ row }">
          <StatusBadge
            :label="row.participationLockedAt ? '已锁定' : '未锁定'"
            :tone="row.participationLockedAt ? 'success' : 'warning'"
            size="sm"
          />
        </template>
        <template #cell-actions="{ row }">
          <div
            v-permission="PermissionCode.SELECTION_ROUND_READ"
            class="flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Button variant="outline" size="xs" @click="openParticipations(row.id)">
              <UsersIcon data-icon="inline-start" />
              参与范围
            </Button>
            <Button variant="outline" size="xs" @click="openPreferences(row.id)"> 志愿进度 </Button>
            <Button variant="outline" size="xs" @click="openMatch(row.id)"> 匹配建议 </Button>
          </div>
        </template>
      </DataTable>

      <!-- 选中轮次后的详情与参与范围配置 -->
      <div v-if="detail" class="rounded-lg border bg-card p-4">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <CalendarClockIcon class="size-4 text-muted-foreground" />
            <h2 class="text-base font-semibold">
              {{ detail.batchName }} · 第 {{ detail.roundNo }} 轮
            </h2>
            <StatusBadge
              :label="isLocked ? '参与范围已锁定' : '参与范围可配置'"
              :tone="isLocked ? 'success' : 'warning'"
              size="sm"
            />
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <Button
              v-if="!isLocked"
              v-permission="PermissionCode.SELECTION_ROUND_MANAGE"
              size="xs"
              variant="outline"
              :disabled="actionSubmitting"
              @click="saveRoundTimes"
            >
              保存时间配置
            </Button>
            <Button
              v-if="!isLocked"
              v-permission="PermissionCode.SELECTION_ROUND_MANAGE"
              size="xs"
              variant="outline"
              :disabled="actionSubmitting"
              @click="submitParticipations(false)"
            >
              保存参与名单
            </Button>
            <Button
              v-if="!isLocked"
              v-permission="PermissionCode.SELECTION_ROUND_MANAGE"
              size="xs"
              :disabled="actionSubmitting"
              @click="submitParticipations(true)"
            >
              <LockIcon data-icon="inline-start" />
              保存并锁定
            </Button>
            <Button
              v-if="!isLocked"
              v-permission="PermissionCode.SELECTION_ROUND_MANAGE"
              size="xs"
              variant="outline"
              :disabled="actionSubmitting"
              @click="submitLock"
            >
              仅锁定
            </Button>
            <Button
              v-else
              v-permission="PermissionCode.SELECTION_PARTICIPATION_UNLOCK"
              size="xs"
              variant="outline"
              :disabled="actionSubmitting"
              @click="unlockOpen = true"
            >
              <UnlockIcon data-icon="inline-start" />
              特殊解锁
            </Button>
          </div>
        </div>

        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field>
            <FieldLabel>志愿开始</FieldLabel>
            <Input v-model="detail.preferenceStartAt" type="datetime-local" :disabled="isLocked" />
          </Field>
          <Field>
            <FieldLabel>志愿截止</FieldLabel>
            <Input v-model="detail.preferenceEndAt" type="datetime-local" :disabled="isLocked" />
          </Field>
          <Field>
            <FieldLabel>教师拟接收开始</FieldLabel>
            <Input v-model="detail.teacherStartAt" type="datetime-local" :disabled="isLocked" />
          </Field>
          <Field>
            <FieldLabel>教师拟接收截止</FieldLabel>
            <Input v-model="detail.teacherEndAt" type="datetime-local" :disabled="isLocked" />
          </Field>
        </div>

        <div class="mt-5">
          <div class="mb-2 flex items-center justify-between">
            <h3 class="text-sm font-medium">
              批次学生名单（已选 {{ managedStudents.length }} / {{ roster.length }}）
            </h3>
            <span class="text-xs text-muted-foreground">
              未勾选的学生不参加本轮选择，但仍是毕业批次有效学生
            </span>
          </div>
          <div class="divide-y rounded-md border">
            <div
              v-for="student in roster"
              :key="student.id"
              class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <div class="flex items-center gap-3">
                <Checkbox
                  :model-value="selected[student.id] === true"
                  :disabled="isLocked"
                  @update:model-value="selected[student.id] = Boolean($event)"
                />
                <span class="font-medium">{{ student.realName }}</span>
                <span class="text-muted-foreground">{{ student.studentNo }}</span>
                <span class="text-xs text-muted-foreground">
                  {{ orPlaceholder(student.departmentName) }} /
                  {{ orPlaceholder(student.majorName) }} /
                  {{ orPlaceholder(student.className) }}
                </span>
              </div>
              <Select
                v-if="selected[student.id]"
                :model-value="modeByStudent[student.id] ?? 'BIDIRECTIONAL'"
                :disabled="isLocked"
                @update:model-value="
                  modeByStudent[student.id] = $event as SelectionParticipationMode
                "
              >
                <SelectTrigger size="sm" class="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="BIDIRECTIONAL">
                    {{ PARTICIPATION_MODE_LABEL.BIDIRECTIONAL }}
                  </SelectItem>
                  <SelectItem value="SELF_SELECTION">
                    {{ PARTICIPATION_MODE_LABEL.SELF_SELECTION }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建轮次 -->
    <Dialog v-model:open="createOpen">
      <DialogContent class="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>新建选择轮次</DialogTitle>
          <DialogDescription
            >配置本批次各阶段时间；志愿截止不得晚于教师拟接收开始时间。</DialogDescription
          >
        </DialogHeader>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field class="sm:col-span-2">
            <FieldLabel>毕业批次</FieldLabel>
            <Select v-model="createForm.batchId">
              <SelectTrigger>
                <SelectValue placeholder="请选择毕业批次" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="batch in batches" :key="batch.id" :value="batch.id">
                  {{ batch.name }}（{{ batch.code }}）
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>志愿开始</FieldLabel>
            <Input v-model="createForm.preferenceStartAt" type="datetime-local" />
          </Field>
          <Field>
            <FieldLabel>志愿截止</FieldLabel>
            <Input v-model="createForm.preferenceEndAt" type="datetime-local" />
          </Field>
          <Field>
            <FieldLabel>教师拟接收开始</FieldLabel>
            <Input v-model="createForm.teacherStartAt" type="datetime-local" />
          </Field>
          <Field>
            <FieldLabel>教师拟接收截止</FieldLabel>
            <Input v-model="createForm.teacherEndAt" type="datetime-local" />
          </Field>
          <Field class="sm:col-span-2">
            <FieldLabel>自主选题教师处理截止（可选）</FieldLabel>
            <Input v-model="createForm.selfSelectTeacherEndAt" type="datetime-local" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="createOpen = false">取消</Button>
          <Button :disabled="actionSubmitting" @click="submitCreate">创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 志愿提交与特殊解锁 -->
    <Dialog v-model:open="prefDialogOpen">
      <DialogContent class="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>学生志愿提交与特殊解锁</DialogTitle>
          <DialogDescription
            >解锁已锁定志愿后，学生可在教师拟接收开始前重新提交。</DialogDescription
          >
        </DialogHeader>
        <div class="max-h-96 divide-y overflow-auto rounded-md border">
          <div
            v-for="item in prefList"
            :key="item.id"
            class="flex items-center justify-between px-3 py-2 text-sm"
          >
            <div>
              <span class="font-medium">{{ item.realName }}</span>
              <span class="ml-2 text-muted-foreground">{{ item.studentNo }}</span>
              <span class="ml-2 text-xs text-muted-foreground">
                {{ PREFERENCE_STATUS_LABEL[item.status] }} · {{ item.preferenceCount }} 个志愿 · v{{
                  item.version
                }}
              </span>
            </div>
            <Button
              v-permission="PermissionCode.SELECTION_PREFERENCE_UNLOCK"
              size="xs"
              variant="outline"
              @click="preparePrefUnlock(item)"
            >
              解锁
            </Button>
          </div>
          <div v-if="prefList.length === 0" class="p-4 text-center text-sm text-muted-foreground">
            暂无学生提交志愿
          </div>
        </div>
        <div v-if="prefUnlockTarget" class="rounded-md border bg-muted/30 p-3">
          <Field>
            <FieldLabel>解锁原因（{{ prefUnlockTarget.realName }}）</FieldLabel>
            <Input v-model="prefUnlockReason" placeholder="必填，写入审计与历史记录" />
          </Field>
          <div class="mt-2 flex justify-end gap-2">
            <Button size="xs" variant="outline" @click="prefUnlockTarget = null">取消</Button>
            <Button
              size="xs"
              :disabled="!prefUnlockReason.trim() || actionSubmitting"
              @click="submitPrefUnlock"
            >
              确认解锁
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <!-- 特殊解锁 -->
    <Dialog v-model:open="unlockOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>特殊解锁参与范围</DialogTitle>
          <DialogDescription>解锁原因将写入审计日志，请如实填写。</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel>解锁原因</FieldLabel>
          <Input v-model="unlockReason" placeholder="例如：补录转班学生参与名单" />
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="unlockOpen = false">取消</Button>
          <Button :disabled="actionSubmitting || !unlockReason.trim()" @click="submitUnlock">
            确认解锁
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <!-- 匹配建议（P4） -->
    <Dialog v-model:open="matchDialogOpen">
      <DialogContent class="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>系统匹配建议</DialogTitle>
          <DialogDescription
            >仅为匹配建议，不直接创建正式分配；需在协调确认后统一发布。</DialogDescription
          >
        </DialogHeader>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs text-muted-foreground">
            <span v-if="matchOverview?.run">
              第 {{ matchOverview.run.runNo }} 次运行 · 输入哈希
              {{ matchOverview.run.inputHash.slice(0, 12) }}… · 建议匹配
              {{ matchOverview.run.statistics.matchedCount }} / 未匹配
              {{ matchOverview.run.statistics.unmatchedCount }} / 冲突
              {{ matchOverview.run.statistics.conflictCount }}
            </span>
            <span v-else>尚未生成匹配建议</span>
          </div>
          <Button
            v-permission="PermissionCode.SELECTION_MATCH_RUN"
            size="sm"
            :disabled="actionSubmitting"
            @click="submitRunMatch"
          >
            运行匹配
          </Button>
        </div>
        <div class="max-h-96 divide-y overflow-auto rounded-md border">
          <div
            v-for="item in matchOverview?.results ?? []"
            :key="item.id"
            class="flex items-center justify-between px-3 py-2 text-sm"
          >
            <span> {{ item.realName }}（{{ item.studentNo }}） </span>
            <div class="flex items-center gap-2">
              <StatusBadge
                :label="MATCH_OUTCOME_LABEL[item.outcome] ?? item.outcome"
                :tone="
                  item.outcome === 'MATCHED'
                    ? 'success'
                    : item.outcome === 'CONFLICT'
                      ? 'warning'
                      : 'neutral'
                "
                size="sm"
              />
              <span class="text-xs text-muted-foreground">
                {{ item.topicCode ?? item.reasonCode ?? '' }}
              </span>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
