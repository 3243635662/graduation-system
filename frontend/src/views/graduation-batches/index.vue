<script setup lang="ts">
/**
 * 毕业批次与名单 /graduation-batches
 *
 * 动态路由只注册了固定 path，因此本页通过 query 参数切换四个子视图：
 *   ?view=batches                  批次列表（本文件的默认视图）
 *   ?view=roster&batchId=<uuid>    批次学生名单
 *   ?view=import&batchId=<uuid>    学生名单导入向导
 *   ?view=result&jobId=<uuid>      导入结果详情
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import * as batchesApi from '@/services/api/graduation-batches.api'
import type {
  GraduationBatchItem,
  GraduationBatchListQuery,
  GraduationBatchStatus,
} from '@/services/types/graduation-batch.type'
import { useAuthStore } from '@/stores/auth'
import { firstIssueMessage } from '@/validators/rbac.schema'
import { ArrowRightIcon, PlusIcon, RefreshCwIcon, SearchIcon, XIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { z } from 'zod'

import BatchRoster from './components/batch-roster.vue'
import ImportResult from './components/import-result.vue'
import ImportWizard from './components/import-wizard.vue'
import {
  GRADUATION_BATCH_STATUS_LABEL,
  GRADUATION_BATCH_STATUS_OPTIONS,
  GRADUATION_BATCH_STATUS_TONE,
  NEXT_GRADUATION_BATCH_STATUS,
} from './constants'
import { useBatchView } from './use-batch-view'

type BatchFilters = Omit<GraduationBatchListQuery, 'page' | 'pageSize'>

const authStore = useAuthStore()
const { view, batchId, jobId, goToRoster } = useBatchView()
const { submitting, submit } = useSubmitAction()

/** 前端校验只用于提前给出友好提示，真正的权限边界在后端 */
const canCreate = computed(
  () => authStore.user?.permissions.includes('graduation:batch:create') ?? false,
)
const canTransition = computed(
  () => authStore.user?.permissions.includes('graduation:batch:transition') ?? false,
)

// ——————————————————————————————————————————————
// 列表
// ——————————————————————————————————————————————

const keyword = ref('')
const statusFilter = ref('ALL')

const filters = (): BatchFilters => ({
  keyword: keyword.value.trim() || undefined,
  status: statusFilter.value === 'ALL' ? undefined : (statusFilter.value as GraduationBatchStatus),
})

const { rows, total, page, pageSize, loading, error, reload, search, changePage, changePageSize } =
  useListQuery<GraduationBatchItem, BatchFilters>({
    fetcher: (params) => batchesApi.listGraduationBatches(params),
    filters,
  })

const columns: DataTableColumn[] = [
  { key: 'code', title: '批次编码', width: '16%' },
  { key: 'name', title: '批次名称', width: '24%' },
  { key: 'academicYear', title: '学年', width: '9%', align: 'center', hideOnMobile: true },
  { key: 'status', title: '状态', width: '11%', align: 'center' },
  { key: 'studentCount', title: '学生数', width: '9%', align: 'center' },
  { key: 'createdAt', title: '创建时间', width: '15%', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '16%', align: 'center' },
]

function handleClearKeyword(): void {
  keyword.value = ''
  void search()
}

function handleStatusChange(value: unknown): void {
  statusFilter.value = String(value ?? 'ALL')
  void search()
}

function handleReset(): void {
  keyword.value = ''
  statusFilter.value = 'ALL'
  void search()
}

// ——————————————————————————————————————————————
// 新建批次
// ——————————————————————————————————————————————

const batchCreateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2, '批次编码至少 2 个字符')
      .max(64, '批次编码最多 64 个字符')
      .regex(/^[A-Za-z0-9_-]+$/, '批次编码只允许字母、数字、下划线与中划线'),
    name: z.string().trim().min(2, '批次名称至少 2 个字符').max(100, '批次名称最多 100 个字符'),
    academicYear: z
      .string()
      .trim()
      .regex(/^\d{4}$/, '学年应为 4 位数字')
      .refine((value) => Number(value) >= 2000 && Number(value) <= 2100, {
        message: '学年应为 2000-2100 之间的整数',
      }),
    startAt: z.string().trim(),
    endAt: z.string().trim(),
  })
  .refine(
    (value) =>
      value.startAt === '' ||
      value.endAt === '' ||
      Date.parse(value.endAt) >= Date.parse(value.startAt),
    { message: '结束时间不能早于开始时间', path: ['endAt'] },
  )

const createOpen = ref(false)
const createForm = ref({ code: '', name: '', academicYear: '', startAt: '', endAt: '' })

function openCreate(): void {
  createForm.value = { code: '', name: '', academicYear: '', startAt: '', endAt: '' }
  createOpen.value = true
}

/** datetime-local 的本地时间字符串转 ISO；留空返回 null */
function toIsoOrNull(value: string): string | null {
  const trimmed = value.trim()

  if (trimmed === '') return null

  const date = new Date(trimmed)

  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

async function submitCreate(): Promise<void> {
  const parsed = batchCreateSchema.safeParse(createForm.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      batchesApi.createGraduationBatch({
        code: parsed.data.code,
        name: parsed.data.name,
        academicYear: Number(parsed.data.academicYear),
        startAt: toIsoOrNull(parsed.data.startAt),
        endAt: toIsoOrNull(parsed.data.endAt),
      }),
    {
      success: '毕业批次已创建',
      onSuccess: () => {
        createOpen.value = false
        void reload()
      },
    },
  )
}

// ——————————————————————————————————————————————
// 状态流转（只允许前进一步）
// ——————————————————————————————————————————————

const transitionOpen = ref(false)
const transitionTarget = ref<GraduationBatchItem | null>(null)

const transitionNext = computed<GraduationBatchStatus | null>(() => {
  const target = transitionTarget.value

  return target ? (NEXT_GRADUATION_BATCH_STATUS[target.status] ?? null) : null
})

function openTransition(row: GraduationBatchItem): void {
  if (!NEXT_GRADUATION_BATCH_STATUS[row.status]) return

  transitionTarget.value = row
  transitionOpen.value = true
}

async function submitTransition(): Promise<void> {
  const target = transitionTarget.value
  const next = transitionNext.value

  if (!target || !next) return

  await submit(() => batchesApi.transitionGraduationBatch(target.id, next), {
    success: `批次状态已更新为「${GRADUATION_BATCH_STATUS_LABEL[next]}」`,
    onSuccess: () => {
      transitionOpen.value = false
      transitionTarget.value = null
      void reload()
    },
  })
}
</script>

<template>
  <!-- 批次学生名单 -->
  <BatchRoster v-if="view === 'roster' && batchId" :batch-id="batchId" />

  <!-- 导入向导 -->
  <ImportWizard v-else-if="view === 'import' && batchId" :batch-id="batchId" />

  <!-- 导入结果详情 -->
  <ImportResult v-else-if="view === 'result' && jobId" :job-id="jobId" />

  <!-- 批次列表（默认视图） -->
  <BasicPage
    v-else
    title="毕业批次与名单"
    description="维护毕业批次及其状态流转，并管理批次内的学生名单与导入任务。"
  >
    <template #actions>
      <Button variant="outline" :disabled="loading" @click="reload">
        <RefreshCwIcon />
        刷新
      </Button>
      <Button v-if="canCreate" @click="openCreate">
        <PlusIcon />
        新建批次
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div class="relative flex-1 sm:max-w-xs">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            :model-value="keyword"
            class="pr-8 pl-9"
            placeholder="搜索批次编码或名称"
            @update:model-value="keyword = String($event)"
            @keyup.enter="search"
          />
          <button
            v-if="keyword"
            type="button"
            class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            aria-label="清空搜索"
            @click="handleClearKeyword"
          >
            <XIcon class="size-3.5" />
          </button>
        </div>

        <Select :model-value="statusFilter" @update:model-value="handleStatusChange">
          <SelectTrigger class="w-full sm:w-[150px]" aria-label="批次状态">
            <SelectValue placeholder="全部状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">全部状态</SelectItem>
            <SelectItem
              v-for="item in GRADUATION_BATCH_STATUS_OPTIONS"
              :key="item.value"
              :value="item.value"
            >
              {{ item.label }}
            </SelectItem>
          </SelectContent>
        </Select>

        <div class="flex items-center gap-2">
          <Button @click="search">
            <SearchIcon />
            查询
          </Button>
          <Button variant="ghost" @click="handleReset">重置</Button>
        </div>
      </div>

      <DataTable
        :columns="columns"
        :rows="rows"
        :loading="loading"
        :error="error"
        :total="total"
        :page="page"
        :page-size="pageSize"
        table-class="table-fixed"
        cell-class="px-3"
        empty-title="没有匹配的毕业批次"
        empty-description="调整筛选条件，或新建一个毕业批次。"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-code="{ row }">
          <span class="font-mono text-xs">{{ row.code }}</span>
        </template>

        <template #cell-name="{ row }">
          <span class="font-medium">{{ row.name }}</span>
        </template>

        <template #cell-academicYear="{ row }">
          <span class="tabular-nums">{{ row.academicYear }}</span>
        </template>

        <template #cell-status="{ row }">
          <StatusBadge
            :label="GRADUATION_BATCH_STATUS_LABEL[row.status]"
            :tone="GRADUATION_BATCH_STATUS_TONE[row.status]"
            size="sm"
          />
        </template>

        <template #cell-studentCount="{ row }">
          <span class="tabular-nums">{{ row.studentCount }}</span>
        </template>

        <template #cell-createdAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.createdAt) }}</span>
        </template>

        <template #cell-actions="{ row }">
          <div class="flex flex-wrap items-center justify-center gap-1">
            <Button variant="ghost" size="sm" @click="goToRoster(row.id)">
              进入名单
              <ArrowRightIcon />
            </Button>
            <Button
              v-if="canTransition && NEXT_GRADUATION_BATCH_STATUS[row.status]"
              variant="ghost"
              size="sm"
              @click="openTransition(row)"
            >
              状态流转
            </Button>
          </div>
        </template>
      </DataTable>
    </div>

    <!-- 新建批次 -->
    <Dialog v-model:open="createOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建毕业批次</DialogTitle>
          <DialogDescription>
            批次创建后为「草稿」状态，可通过状态流转逐步推进到「已归档」。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <Label for="batch-code">批次编码</Label>
            <Input
              id="batch-code"
              :model-value="createForm.code"
              placeholder="例如 2026-SPRING"
              @update:model-value="createForm.code = String($event)"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="batch-name">批次名称</Label>
            <Input
              id="batch-name"
              :model-value="createForm.name"
              placeholder="例如 2026 届春季毕业设计"
              @update:model-value="createForm.name = String($event)"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="batch-year">学年</Label>
            <Input
              id="batch-year"
              :model-value="createForm.academicYear"
              placeholder="例如 2026"
              inputmode="numeric"
              @update:model-value="createForm.academicYear = String($event)"
            />
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label for="batch-start">开始时间（可选）</Label>
              <Input
                id="batch-start"
                type="datetime-local"
                :model-value="createForm.startAt"
                @update:model-value="createForm.startAt = String($event)"
              />
            </div>

            <div class="flex flex-col gap-1.5">
              <Label for="batch-end">结束时间（可选）</Label>
              <Input
                id="batch-end"
                type="datetime-local"
                :model-value="createForm.endAt"
                @update:model-value="createForm.endAt = String($event)"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="createOpen = false">取消</Button>
          <Button :disabled="submitting" @click="submitCreate">创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 状态流转确认 -->
    <Dialog v-model:open="transitionOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>确认流转批次状态</DialogTitle>
          <DialogDescription> 状态只能沿固定顺序前进一步，流转后不可回退。 </DialogDescription>
        </DialogHeader>

        <div v-if="transitionTarget" class="flex flex-col gap-3 text-sm">
          <div class="rounded-md border p-3">
            <p class="font-medium">{{ transitionTarget.name }}</p>
            <p class="mt-1 font-mono text-xs text-muted-foreground">
              {{ transitionTarget.code }} · {{ transitionTarget.academicYear }} 学年
            </p>
          </div>

          <div class="flex items-center gap-2">
            <StatusBadge
              :label="GRADUATION_BATCH_STATUS_LABEL[transitionTarget.status]"
              :tone="GRADUATION_BATCH_STATUS_TONE[transitionTarget.status]"
              size="sm"
            />
            <ArrowRightIcon class="size-4 text-muted-foreground" />
            <StatusBadge
              v-if="transitionNext"
              :label="GRADUATION_BATCH_STATUS_LABEL[transitionNext]"
              :tone="GRADUATION_BATCH_STATUS_TONE[transitionNext]"
              size="sm"
            />
          </div>

          <p class="text-xs text-muted-foreground">
            当前学生数：{{ orPlaceholder(transitionTarget.studentCount) }}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="transitionOpen = false">
            取消
          </Button>
          <Button :disabled="submitting || !transitionNext" @click="submitTransition">
            确认流转
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
