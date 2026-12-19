<script setup lang="ts">
/**
 * 我的课题 /topics/my
 *
 * 教师查看并管理自己创建的课题：创建、编辑草稿、提交审核、撤回，
 * 以及查看版本快照与审核历史。
 */
import ConfirmDialog from '@/components/confirm-dialog.vue'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import {
  TOPIC_STATUS_LABEL,
  TOPIC_STATUS_OPTIONS,
  TOPIC_STATUS_TONE,
  TOPIC_VERSION_STATUS_LABEL,
  TOPIC_VERSION_STATUS_TONE,
  createTopic,
  getTopic,
  listMyTopics,
  submitTopicReview,
  updateTopic,
  withdrawTopic,
} from '@/services/api/topics.api'
import type {
  CreateTopicInput,
  TopicDetail,
  TopicListItem,
  TopicListQuery,
  TopicStatus,
  UpdateTopicInput,
} from '@graduation/shared'
import { PermissionCode } from '@graduation/shared'
import {
  EyeIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  Undo2Icon,
  XIcon,
} from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'

import TopicFormDialog from './components/topic-form-dialog.vue'

type TopicFilters = Omit<TopicListQuery, 'page' | 'pageSize'>
type PendingAction = { type: 'submit' | 'withdraw'; row: TopicListItem }

/** tsconfig lib 未包含 ES2023，暂不能用 toSorted，复制一份再排序 */
function sortVersionsDescending<T extends { version: number }>(items: T[]): T[] {
  // oxlint-disable-next-line unicorn/no-array-sort -- lib 中没有 toSorted
  return [...items].sort((a, b) => b.version - a.version)
}

function sortReviewsDescending<T extends { reviewedAt: string }>(items: T[]): T[] {
  // oxlint-disable-next-line unicorn/no-array-sort -- lib 中没有 toSorted
  return [...items].sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))
}

const { submitting, submit } = useSubmitAction()
const { submitting: detailLoading, submit: loadDetail } = useSubmitAction()

// ——————————————————————————————————————————————
// 列表与筛选
// ——————————————————————————————————————————————

const keyword = ref('')
const batchId = ref('')
const statusFilter = ref<TopicStatus | 'ALL'>('ALL')

const filters = (): TopicFilters => ({
  keyword: keyword.value.trim() || undefined,
  batchId: batchId.value.trim() || undefined,
  status: statusFilter.value === 'ALL' ? undefined : statusFilter.value,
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
} = useListQuery<TopicListItem, TopicFilters>({
  fetcher: (params) => listMyTopics(params),
  filters,
})

const columns: DataTableColumn[] = [
  { key: 'code', title: '课题编码', width: '14%' },
  { key: 'title', title: '课题名称', width: '24%' },
  { key: 'batchName', title: '所属批次', width: '13%', hideOnMobile: true },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
  { key: 'version', title: '版本', width: '9%', align: 'center' },
  { key: 'submittedAt', title: '提交时间', width: '13%', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '30%', align: 'center' },
]

function handleStatusChange(value: unknown): void {
  statusFilter.value = (value ?? 'ALL') as TopicStatus | 'ALL'
  void search()
}

function handleReset(): void {
  keyword.value = ''
  batchId.value = ''
  statusFilter.value = 'ALL'
  void search()
}

// ——————————————————————————————————————————————
// 创建 / 编辑
// ——————————————————————————————————————————————

const formOpen = ref(false)
const editingTopic = ref<TopicDetail | null>(null)

function openCreate(): void {
  editingTopic.value = null
  formOpen.value = true
}

/** 后端允许编辑的主体状态：草稿 / 已通过 / 已发布；关闭与撤回不可改 */
const EDITABLE_TOPIC_STATUSES: readonly TopicStatus[] = ['DRAFT', 'APPROVED', 'PUBLISHED']

function openEdit(row: TopicListItem): void {
  if (!EDITABLE_TOPIC_STATUSES.includes(row.status)) return

  editingTopic.value = null
  formOpen.value = true

  void loadDetail(
    async () => {
      const detail = await getTopic(row.id)
      const latest = detail.versions.find((version) => version.version === detail.currentVersion)

      // 主体状态可能是历史发布留下的 PUBLISHED，但最新版本正在审核时同样禁止修改
      if (latest?.status === 'PENDING_REVIEW') {
        toast.error('最新版本正在审核中，暂不能修改')

        formOpen.value = false

        return
      }

      editingTopic.value = detail
    },
    {
      onError: () => {
        formOpen.value = false
      },
    },
  )
}

function handleFormSubmit(payload: CreateTopicInput | UpdateTopicInput): void {
  const topic = editingTopic.value

  if (topic) {
    void submit(() => updateTopic(topic.id, payload as UpdateTopicInput), {
      success: '课题新版本已保存',
      onSuccess: () => {
        formOpen.value = false
        void reload()
      },
    })

    return
  }

  void submit(() => createTopic(payload as CreateTopicInput), {
    success: '课题已创建',
    onSuccess: () => {
      formOpen.value = false
      void reload()
    },
  })
}

// ——————————————————————————————————————————————
// 提交审核 / 撤回
// ——————————————————————————————————————————————

const confirmOpen = ref(false)
const pendingAction = ref<PendingAction | null>(null)

const confirmTitle = computed(() =>
  pendingAction.value?.type === 'withdraw' ? '撤回课题审核' : '提交课题审核',
)
const confirmDescription = computed(() => {
  const action = pendingAction.value

  if (!action) return ''

  return action.type === 'withdraw'
    ? `确认撤回「${action.row.title}」的审核申请？撤回后可继续编辑并重新提交。`
    : `确认提交「${action.row.title}」进入审核？提交期间将无法修改课题内容。`
})

function openAction(type: PendingAction['type'], row: TopicListItem): void {
  pendingAction.value = { type, row }
  confirmOpen.value = true
}

function handleConfirm(): void {
  const action = pendingAction.value

  if (!action) return

  void submit(
    () =>
      action.type === 'withdraw' ? withdrawTopic(action.row.id) : submitTopicReview(action.row.id),
    {
      success: action.type === 'withdraw' ? '课题已撤回' : '课题已提交审核',
      onSuccess: () => {
        pendingAction.value = null
        void reload()
      },
    },
  )
}

// ——————————————————————————————————————————————
// 详情：版本与审核历史
// ——————————————————————————————————————————————

const detailOpen = ref(false)
const topicDetail = ref<TopicDetail | null>(null)
const detailFailed = ref(false)

const sortedVersions = computed(() =>
  topicDetail.value ? sortVersionsDescending(topicDetail.value.versions) : [],
)
const sortedReviews = computed(() =>
  topicDetail.value ? sortReviewsDescending(topicDetail.value.reviews) : [],
)

function openDetail(row: TopicListItem): void {
  topicDetail.value = null
  detailFailed.value = false
  detailOpen.value = true

  void loadDetail(
    async () => {
      topicDetail.value = await getTopic(row.id)
    },
    {
      onError: () => {
        detailFailed.value = true
      },
    },
  )
}
</script>

<template>
  <BasicPage title="我的课题" description="管理本人申报的毕业设计课题，跟踪审核进度与版本变更。">
    <template #actions>
      <Button variant="outline" :disabled="loading" @click="refresh">
        <RefreshCwIcon :class="refreshing && 'animate-spin'" />
        刷新
      </Button>
      <Button v-permission="PermissionCode.GRADUATION_TOPIC_CREATE" @click="openCreate">
        <PlusIcon />
        新建课题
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
            placeholder="搜索课题编码或名称"
            @update:model-value="keyword = String($event)"
            @keyup.enter="search"
          />
          <button
            v-if="keyword"
            type="button"
            class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            aria-label="清空搜索"
            @click="keyword = ''"
          >
            <XIcon class="size-3.5" />
          </button>
        </div>

        <Input
          :model-value="batchId"
          class="sm:w-48"
          placeholder="批次 ID（非编码，可选）"
          @update:model-value="batchId = String($event)"
          @keyup.enter="search"
        />

        <Select :model-value="statusFilter" @update:model-value="handleStatusChange">
          <SelectTrigger class="w-full sm:w-[150px]" aria-label="课题状态">
            <SelectValue placeholder="全部状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">全部状态</SelectItem>
            <SelectItem v-for="item in TOPIC_STATUS_OPTIONS" :key="item.value" :value="item.value">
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
        empty-title="还没有课题"
        empty-description="点击「新建课题」开始申报。"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-code="{ row }">
          <span class="font-mono text-xs">{{ row.code }}</span>
        </template>

        <template #cell-title="{ row }">
          <span class="font-medium">{{ row.title }}</span>
        </template>

        <template #cell-batchName="{ row }">
          <span class="text-muted-foreground">{{ orPlaceholder(row.batchName) }}</span>
        </template>

        <template #cell-status="{ row }">
          <StatusBadge
            :label="TOPIC_STATUS_LABEL[row.status]"
            :tone="TOPIC_STATUS_TONE[row.status]"
            size="sm"
          />
        </template>

        <template #cell-version="{ row }">
          <span class="tabular-nums">V{{ row.currentVersion }}</span>
        </template>

        <template #cell-submittedAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.submittedAt) }}</span>
        </template>

        <template #cell-actions="{ row }">
          <div class="flex items-center justify-center gap-1 whitespace-nowrap">
            <Button variant="outline" size="xs" @click="openDetail(row)">
              <EyeIcon data-icon="inline-start" />
              详情
            </Button>
            <Button
              v-if="EDITABLE_TOPIC_STATUSES.includes(row.status)"
              variant="outline"
              size="xs"
              @click="openEdit(row)"
            >
              <PencilIcon data-icon="inline-start" />
              编辑
            </Button>
            <Button
              v-if="row.status === 'DRAFT'"
              variant="outline"
              size="xs"
              @click="openAction('submit', row)"
            >
              <SendIcon data-icon="inline-start" />
              提交审核
            </Button>
            <Button
              v-if="row.status === 'PENDING_REVIEW'"
              variant="outline"
              size="xs"
              @click="openAction('withdraw', row)"
            >
              <Undo2Icon data-icon="inline-start" />
              撤回
            </Button>
          </div>
        </template>
      </DataTable>
    </div>

    <TopicFormDialog
      v-model:open="formOpen"
      :submitting="submitting || detailLoading"
      :topic="editingTopic"
      @submit="handleFormSubmit"
    />

    <ConfirmDialog
      v-model:open="confirmOpen"
      :is-loading="submitting"
      confirm-button-text="确认"
      @confirm="handleConfirm"
    >
      <template #title>{{ confirmTitle }}</template>
      <template #description>{{ confirmDescription }}</template>
    </ConfirmDialog>

    <!-- 课题详情：版本快照与审核历史 -->
    <Dialog v-model:open="detailOpen">
      <DialogContent class="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{{ topicDetail?.title ?? '课题详情' }}</DialogTitle>
          <DialogDescription v-if="topicDetail">
            {{ topicDetail.code }} · {{ orPlaceholder(topicDetail.batchName) }} ·
            {{ orPlaceholder(topicDetail.teacherName) }}
          </DialogDescription>
        </DialogHeader>

        <div
          v-if="detailLoading && !topicDetail"
          class="py-10 text-center text-sm text-muted-foreground"
        >
          正在加载课题详情…
        </div>
        <div v-else-if="detailFailed" class="py-10 text-center text-sm text-destructive">
          课题详情加载失败，请关闭后重试。
        </div>

        <template v-else-if="topicDetail">
          <div class="flex items-center gap-2">
            <StatusBadge
              :label="TOPIC_STATUS_LABEL[topicDetail.status]"
              :tone="TOPIC_STATUS_TONE[topicDetail.status]"
              size="sm"
            />
            <span class="text-xs text-muted-foreground">
              当前版本 V{{ topicDetail.currentVersion }} · 已发布版本
              {{
                topicDetail.publishedVersion === null ? '无' : `V${topicDetail.publishedVersion}`
              }}
            </span>
          </div>

          <Tabs default-value="versions">
            <TabsList>
              <TabsTrigger value="versions">版本历史</TabsTrigger>
              <TabsTrigger value="reviews">审核记录</TabsTrigger>
            </TabsList>

            <TabsContent value="versions" class="flex flex-col gap-3">
              <div
                v-for="version in sortedVersions"
                :key="version.id"
                class="rounded-md border p-3 text-sm"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-medium">V{{ version.version }} · {{ version.title }}</span>
                  <StatusBadge
                    :label="TOPIC_VERSION_STATUS_LABEL[version.status]"
                    :tone="TOPIC_VERSION_STATUS_TONE[version.status]"
                    size="sm"
                  />
                  <span class="text-xs text-muted-foreground">
                    {{ formatDateTime(version.createdAt) }}
                  </span>
                </div>
                <p class="mt-2 whitespace-pre-wrap text-muted-foreground">{{ version.abstract }}</p>
                <p v-if="version.changeNote" class="mt-1 text-xs text-muted-foreground">
                  变更说明：{{ version.changeNote }}
                </p>
              </div>
              <p
                v-if="sortedVersions.length === 0"
                class="py-6 text-center text-sm text-muted-foreground"
              >
                暂无版本记录
              </p>
            </TabsContent>

            <TabsContent value="reviews" class="flex flex-col gap-3">
              <div
                v-for="review in sortedReviews"
                :key="review.id"
                class="rounded-md border p-3 text-sm"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-medium">{{ review.reviewerName }}</span>
                  <StatusBadge
                    :label="review.decision === 'APPROVED' ? '通过' : '退回'"
                    :tone="review.decision === 'APPROVED' ? 'success' : 'danger'"
                    size="sm"
                  />
                  <span class="text-xs text-muted-foreground">
                    V{{ review.version }} · {{ formatDateTime(review.reviewedAt) }}
                  </span>
                </div>
                <p class="mt-1 whitespace-pre-wrap text-muted-foreground">
                  {{ orPlaceholder(review.comment) }}
                </p>
              </div>
              <p
                v-if="sortedReviews.length === 0"
                class="py-6 text-center text-sm text-muted-foreground"
              >
                暂无审核记录
              </p>
            </TabsContent>
          </Tabs>
        </template>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
