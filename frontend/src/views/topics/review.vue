<script setup lang="ts">
/**
 * 课题审核 /topics/review
 *
 * 管理员查看组织范围内待审核课题：审核通过/退回、发布已通过课题、
 * 关闭已发布课题，并查看版本快照与审核历史。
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
  DialogFooter,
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
import { Textarea } from '@/components/ui/textarea'
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import {
  TOPIC_STATUS_LABEL,
  TOPIC_STATUS_OPTIONS,
  TOPIC_STATUS_TONE,
  TOPIC_VERSION_STATUS_LABEL,
  TOPIC_VERSION_STATUS_TONE,
  closeTopic,
  getTopic,
  listPendingTopics,
  publishTopic,
  reviewTopic,
} from '@/services/api/topics.api'
import type {
  TopicDetail,
  TopicListItem,
  TopicListQuery,
  TopicReviewDecision,
  TopicStatus,
} from '@graduation/shared'
import { PermissionCode } from '@graduation/shared'
import {
  CheckIcon,
  EyeIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  Undo2Icon,
  XIcon,
} from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'

type TopicFilters = Omit<TopicListQuery, 'page' | 'pageSize'>
type PendingAction = { type: 'publish' | 'close'; row: TopicListItem }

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
/** 待审核列表默认只看待审核课题 */
const statusFilter = ref<TopicStatus | 'ALL'>('PENDING_REVIEW')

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
  fetcher: (params) => listPendingTopics(params),
  filters,
})

const columns: DataTableColumn[] = [
  { key: 'code', title: '课题编码', width: '14%' },
  { key: 'title', title: '课题名称', width: '25%' },
  { key: 'teacherName', title: '申报教师', width: '12%', hideOnMobile: true },
  { key: 'batchName', title: '所属批次', width: '13%', hideOnMobile: true },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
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
  statusFilter.value = 'PENDING_REVIEW'
  void search()
}

// ——————————————————————————————————————————————
// 审核：结论 + 必填意见
// ——————————————————————————————————————————————

const reviewOpen = ref(false)
const reviewTarget = ref<TopicListItem | null>(null)
const reviewDecision = ref<TopicReviewDecision>('APPROVED')
const reviewComment = ref('')

function openReview(row: TopicListItem): void {
  reviewTarget.value = row
  reviewDecision.value = 'APPROVED'
  reviewComment.value = ''
  reviewOpen.value = true
}

function handleReview(): void {
  const target = reviewTarget.value

  if (!target) return

  const comment = reviewComment.value.trim()

  if (!comment) {
    toast.error('请填写审核意见')

    return
  }

  void submit(() => reviewTopic(target.id, { decision: reviewDecision.value, comment }), {
    success: reviewDecision.value === 'APPROVED' ? '课题审核已通过' : '课题已退回',
    onSuccess: () => {
      reviewOpen.value = false
      reviewTarget.value = null
      void reload()
    },
  })
}

// ——————————————————————————————————————————————
// 发布 / 关闭
// ——————————————————————————————————————————————

const confirmOpen = ref(false)
const pendingAction = ref<PendingAction | null>(null)

const confirmTitle = computed(() =>
  pendingAction.value?.type === 'close' ? '关闭已发布课题' : '发布已通过课题',
)
const confirmDescription = computed(() => {
  const action = pendingAction.value

  if (!action) return ''

  return action.type === 'close'
    ? `确认关闭「${action.row.title}」？关闭后学生将无法继续选择该课题。`
    : `确认发布「${action.row.title}」？发布后将在课题中心对全体角色可见。`
})

function openAction(type: PendingAction['type'], row: TopicListItem): void {
  pendingAction.value = { type, row }
  confirmOpen.value = true
}

function handleConfirm(): void {
  const action = pendingAction.value

  if (!action) return

  void submit(
    () => (action.type === 'close' ? closeTopic(action.row.id) : publishTopic(action.row.id)),
    {
      success: action.type === 'close' ? '课题已关闭' : '课题已发布',
      onSuccess: () => {
        pendingAction.value = null
        void reload()
      },
    },
  )
}

// ——————————————————————————————————————————————
// 详情：版本快照与审核历史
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
  <BasicPage title="课题审核" description="审核教师申报的课题版本，并管理课题发布与关闭。">
    <template #actions>
      <Button variant="outline" :disabled="loading" @click="refresh">
        <RefreshCwIcon :class="refreshing && 'animate-spin'" />
        刷新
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
        empty-title="没有待处理的课题"
        empty-description="调整筛选条件后再试。"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-code="{ row }">
          <span class="font-mono text-xs">{{ row.code }}</span>
        </template>

        <template #cell-title="{ row }">
          <span class="font-medium">{{ row.title }}</span>
        </template>

        <template #cell-teacherName="{ row }">
          <span>{{ orPlaceholder(row.teacherName) }}</span>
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

        <template #cell-submittedAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.submittedAt) }}</span>
        </template>

        <template #cell-actions="{ row }">
          <div
            v-permission="PermissionCode.GRADUATION_TOPIC_REVIEW"
            class="flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Button variant="outline" size="xs" @click="openDetail(row)">
              <EyeIcon data-icon="inline-start" />
              详情
            </Button>
            <Button
              v-if="row.status === 'PENDING_REVIEW'"
              variant="outline"
              size="xs"
              @click="openReview(row)"
            >
              <CheckIcon data-icon="inline-start" />
              审核
            </Button>
            <Button
              v-if="row.status === 'APPROVED'"
              variant="outline"
              size="xs"
              @click="openAction('publish', row)"
            >
              <SendIcon data-icon="inline-start" />
              发布
            </Button>
            <Button
              v-if="row.status === 'PUBLISHED'"
              variant="outline"
              size="xs"
              @click="openAction('close', row)"
            >
              <Undo2Icon data-icon="inline-start" />
              关闭
            </Button>
          </div>
        </template>
      </DataTable>
    </div>

    <!-- 审核意见 -->
    <Dialog v-model:open="reviewOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>审核课题</DialogTitle>
          <DialogDescription v-if="reviewTarget">
            {{ reviewTarget.code }} · {{ reviewTarget.title }}
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <Select v-model="reviewDecision">
            <SelectTrigger aria-label="审核结论">
              <SelectValue placeholder="选择审核结论" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="APPROVED">通过</SelectItem>
              <SelectItem value="RETURNED">退回</SelectItem>
            </SelectContent>
          </Select>

          <Textarea v-model="reviewComment" class="min-h-24" placeholder="请填写审核意见（必填）" />
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="reviewOpen = false">取消</Button>
          <Button :disabled="submitting" @click="handleReview">
            {{ reviewDecision === 'APPROVED' ? '确认通过' : '确认退回' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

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
              <TabsTrigger value="versions">版本快照</TabsTrigger>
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
                    {{ formatDateTime(version.submittedAt ?? version.createdAt) }}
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
