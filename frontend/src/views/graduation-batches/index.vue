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
import * as batchesApi from '@/services/api/graduation-batches.api'
import type {
  CreateGraduationBatchInput,
  GraduationBatchItem,
  GraduationBatchListQuery,
  GraduationBatchStatus,
} from '@/services/types/graduation-batch.type'
import { useAuthStore } from '@/stores/auth'
import {
  ArrowRightIcon,
  CalendarDaysIcon,
  FileSpreadsheetIcon,
  GraduationCapIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from '@lucide/vue'
import { computed, ref } from 'vue'

import BatchOverviewIllustration from './components/batch-overview-illustration.vue'
import BatchRoster from './components/batch-roster.vue'
import CreateBatchDialog from './components/create-batch-dialog.vue'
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
const canDelete = computed(
  () => authStore.user?.permissions.includes('graduation:batch:delete') ?? false,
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

const {
  rows,
  total,
  page,
  pageSize,
  loading,
  error,
  reload,
  refresh,
  refreshing,
  search,
  changePage,
  changePageSize,
} = useListQuery<GraduationBatchItem, BatchFilters>({
  fetcher: (params) => batchesApi.listGraduationBatches(params),
  filters,
})

/** 列表接口只返回当前页，名单相关统计明确标注“本页”，不冒充全站数据。 */
const pendingImportCount = computed(() => rows.value.filter((row) => row.studentCount === 0).length)
const pageStudentCount = computed(() => rows.value.reduce((sum, row) => sum + row.studentCount, 0))

const columns: DataTableColumn[] = [
  { key: 'code', title: '批次编码', width: '15%' },
  { key: 'name', title: '批次名称', width: '20%' },
  { key: 'academicYear', title: '学年', width: '9%', align: 'center', hideOnMobile: true },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
  { key: 'studentCount', title: '学生数', width: '9%', align: 'center' },
  { key: 'createdAt', title: '创建时间', width: '13%', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '24%', align: 'center' },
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
// 新建批次：校验与表单状态在弹窗组件内，页面只负责提交
// ——————————————————————————————————————————————

const createOpen = ref(false)

function handleCreate(payload: CreateGraduationBatchInput): void {
  void submit(() => batchesApi.createGraduationBatch(payload), {
    success: '毕业批次已创建',
    onSuccess: () => {
      createOpen.value = false
      void reload()
    },
  })
}

// ——————————————————————————————————————————————
// 软删除：移入回收站（30 天后可永久清理）
// ——————————————————————————————————————————————

const deleteOpen = ref(false)
const deleteTarget = ref<GraduationBatchItem | null>(null)
const deletePassword = ref('')

function openDelete(row: GraduationBatchItem): void {
  deleteTarget.value = row
  deletePassword.value = ''
  deleteOpen.value = true
}

function submitDelete(): void {
  const target = deleteTarget.value

  if (!target) return

  void submit(
    () => batchesApi.softDeleteGraduationBatch(target.id, { password: deletePassword.value }),
    {
      success: '批次已移入回收站，30 天后将自动清理',
      onSuccess: () => {
        deleteOpen.value = false
        deleteTarget.value = null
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
      <Button variant="outline" :disabled="loading" @click="refresh">
        <RefreshCwIcon :class="refreshing && 'animate-spin'" />
        刷新
      </Button>
      <Button v-if="canCreate" @click="createOpen = true">
        <PlusIcon />
        新建批次
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <div class="flex flex-col gap-4 rounded-lg border border-primary/15 bg-primary/5 p-4">
        <div class="flex items-start gap-3">
          <GraduationCapIcon class="mt-0.5 size-5 shrink-0 text-primary" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium">毕业批次概览</p>
            <p class="mt-0.5 text-xs text-muted-foreground">
              每年通常维护一个批次；名单为空的批次可随时进入导入向导补充学生数据。
            </p>
          </div>
          <BatchOverviewIllustration class="hidden h-auto w-28 shrink-0 text-primary md:block" />
        </div>

        <div class="stagger-children grid gap-2 sm:grid-cols-3">
          <div class="rounded-md border bg-card/80 px-3 py-2">
            <div class="flex items-center justify-between text-xs text-muted-foreground">
              <span>全部批次</span>
              <CalendarDaysIcon class="size-4 text-primary" />
            </div>
            <p class="mt-1 text-xl font-semibold tabular-nums">
              {{ total }}
              <span class="ml-1 text-xs font-normal text-muted-foreground">当前筛选结果</span>
            </p>
          </div>

          <div class="rounded-md border bg-card/80 px-3 py-2">
            <div class="flex items-center justify-between text-xs text-muted-foreground">
              <span>待导入名单</span>
              <FileSpreadsheetIcon class="size-4 text-primary" />
            </div>
            <p class="mt-1 text-xl font-semibold tabular-nums">
              {{ pendingImportCount }}
              <span class="ml-1 text-xs font-normal text-muted-foreground">本页 · 名单为空</span>
            </p>
          </div>

          <div class="rounded-md border bg-card/80 px-3 py-2">
            <div class="flex items-center justify-between text-xs text-muted-foreground">
              <span>本页学生数</span>
              <UsersIcon class="size-4 text-primary" />
            </div>
            <p class="mt-1 text-xl font-semibold tabular-nums">
              {{ pageStudentCount }}
              <span class="ml-1 text-xs font-normal text-muted-foreground">本页批次累计</span>
            </p>
          </div>
        </div>
      </div>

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
          <div class="flex items-center justify-center gap-1 whitespace-nowrap">
            <Button variant="outline" size="xs" @click="goToRoster(row.id)">
              进入名单
              <ArrowRightIcon data-icon="inline-end" />
            </Button>
            <Button
              v-if="canTransition && NEXT_GRADUATION_BATCH_STATUS[row.status]"
              variant="outline"
              size="xs"
              @click="openTransition(row)"
            >
              状态流转
            </Button>
            <Button
              v-if="canDelete"
              variant="outline"
              size="xs"
              class="danger-icon-bright hover:danger-icon-bright"
              @click="openDelete(row)"
            >
              <Trash2Icon data-icon="inline-start" />
              删除
            </Button>
          </div>
        </template>
      </DataTable>
    </div>

    <CreateBatchDialog v-model:open="createOpen" :submitting="submitting" @submit="handleCreate" />

    <!-- 移入回收站：本人密码二次确认 -->
    <Dialog v-model:open="deleteOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>将批次移入回收站</DialogTitle>
          <DialogDescription>
            批次及其学生名单、导入记录会保留在回收站 30 天，期间可以恢复。需要输入当前登录密码确认。
          </DialogDescription>
        </DialogHeader>

        <div v-if="deleteTarget" class="flex flex-col gap-3 text-sm">
          <div class="rounded-md border p-3">
            <p class="font-medium">{{ deleteTarget.name }}</p>
            <p class="mt-1 font-mono text-xs text-muted-foreground">
              {{ deleteTarget.code }} · {{ deleteTarget.academicYear }} 学年
            </p>
          </div>

          <Field>
            <FieldLabel for="batch-delete-password">当前密码</FieldLabel>
            <Input
              id="batch-delete-password"
              v-model="deletePassword"
              type="password"
              autocomplete="current-password"
              placeholder="请输入当前登录密码"
              @keyup.enter="submitDelete"
            />
          </Field>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="deleteOpen = false">取消</Button>
          <Button variant="destructive" :disabled="submitting" @click="submitDelete">
            确认移入回收站
          </Button>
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
