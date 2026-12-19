<script setup lang="ts">
/**
 * 课题中心 /topics
 *
 * 面向全部角色：默认浏览已发布课题，支持批次/状态/关键词筛选与分页，
 * 点击行查看已发布版本详情。按权限展示「我的课题」「去审核」入口。
 */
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
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import {
  TOPIC_STATUS_LABEL,
  TOPIC_STATUS_OPTIONS,
  TOPIC_STATUS_TONE,
  getTopic,
  listTopics,
} from '@/services/api/topics.api'
import { useAuthStore } from '@/stores/auth'
import type { TopicDetail, TopicListItem, TopicListQuery, TopicStatus } from '@graduation/shared'
import { PermissionCode, RoleCode } from '@graduation/shared'
import { RefreshCwIcon, SearchIcon, XIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'

type TopicFilters = Omit<TopicListQuery, 'page' | 'pageSize'>

const router = useRouter()
const authStore = useAuthStore()
const { submitting: detailLoading, submit: loadDetail } = useSubmitAction()

const REVIEW_ROLES: readonly string[] = [
  RoleCode.SCHOOL_ADMIN,
  RoleCode.DEPARTMENT_ADMIN,
  RoleCode.MAJOR_ADMIN,
]
const canOpenMyTopics = computed(() =>
  authStore.roles.some((role) => role.code === RoleCode.TEACHER),
)
const canOpenReview = computed(() =>
  authStore.roles.some((role) => REVIEW_ROLES.includes(role.code)),
)

// ——————————————————————————————————————————————
// 列表与筛选
// ——————————————————————————————————————————————

const keyword = ref('')
const batchId = ref('')
/** 课题中心默认只看已发布课题 */
const statusFilter = ref<TopicStatus | 'ALL'>('PUBLISHED')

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
  refresh,
  refreshing,
  search,
  changePage,
  changePageSize,
} = useListQuery<TopicListItem, TopicFilters>({
  fetcher: (params) => listTopics(params),
  filters,
})

const columns: DataTableColumn[] = [
  { key: 'code', title: '课题编码', width: '15%' },
  { key: 'title', title: '课题名称', width: '27%' },
  { key: 'batchName', title: '所属批次', width: '14%', hideOnMobile: true },
  { key: 'teacherName', title: '指导教师', width: '12%', hideOnMobile: true },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
  { key: 'publishedAt', title: '发布时间', width: '14%', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '8%', align: 'center' },
]

function handleStatusChange(value: unknown): void {
  statusFilter.value = (value ?? 'ALL') as TopicStatus | 'ALL'
  void search()
}

function handleReset(): void {
  keyword.value = ''
  batchId.value = ''
  statusFilter.value = 'PUBLISHED'
  void search()
}

// ——————————————————————————————————————————————
// 详情：只展示 publishedVersion 对应版本，不展示草稿
// ——————————————————————————————————————————————

const detailOpen = ref(false)
const topicDetail = ref<TopicDetail | null>(null)
const detailFailed = ref(false)

const publishedVersion = computed(() => {
  const detail = topicDetail.value

  if (!detail || detail.publishedVersion === null) return null

  return detail.versions.find((version) => version.version === detail.publishedVersion) ?? null
})

const publishedFields = computed(() => {
  const version = publishedVersion.value

  if (!version) return []

  return [
    { label: '课题名称', value: version.title },
    { label: '课题简介', value: version.abstract },
    { label: '课题类别', value: version.category },
    { label: '研究方向', value: version.researchDirection },
    { label: '研究目标', value: version.objectives },
    { label: '能力要求', value: version.requirements },
    { label: '预期成果', value: version.expectedResults },
  ].filter((item): item is { label: string; value: string } => Boolean(item.value))
})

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
  <BasicPage title="课题中心" description="浏览与检索全校已发布的毕业设计课题，查看课题详情。">
    <template #actions>
      <Button variant="outline" :disabled="loading" @click="refresh">
        <RefreshCwIcon :class="refreshing && 'animate-spin'" />
        刷新
      </Button>
      <Button
        v-if="canOpenMyTopics"
        v-permission="PermissionCode.GRADUATION_TOPIC_CREATE"
        variant="outline"
        @click="router.push('/topics/my')"
      >
        我的课题
      </Button>
      <Button
        v-if="canOpenReview"
        v-permission="PermissionCode.GRADUATION_TOPIC_REVIEW"
        variant="outline"
        @click="router.push('/topics/review')"
      >
        去审核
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
        clickable
        empty-title="没有匹配的课题"
        empty-description="调整筛选条件后再试。"
        @update:page="changePage"
        @update:page-size="changePageSize"
        @row-click="openDetail"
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

        <template #cell-teacherName="{ row }">
          <span>{{ orPlaceholder(row.teacherName) }}</span>
        </template>

        <template #cell-status="{ row }">
          <StatusBadge
            :label="TOPIC_STATUS_LABEL[row.status]"
            :tone="TOPIC_STATUS_TONE[row.status]"
            size="sm"
          />
        </template>

        <template #cell-publishedAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.publishedAt) }}</span>
        </template>

        <template #cell-actions="{ row }">
          <Button variant="outline" size="xs" @click.stop="openDetail(row)">详情</Button>
        </template>
      </DataTable>
    </div>

    <!-- 课题详情：仅展示已发布版本 -->
    <Dialog v-model:open="detailOpen">
      <DialogContent class="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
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
            <span
              v-if="topicDetail.publishedVersion !== null"
              class="text-xs text-muted-foreground"
            >
              已发布版本 V{{ topicDetail.publishedVersion }} ·
              {{ formatDateTime(topicDetail.publishedAt) }}
            </span>
          </div>

          <div
            v-if="!publishedVersion"
            class="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground"
          >
            该课题尚无已发布版本，暂不可查看内容。
          </div>

          <dl v-else class="grid gap-3 sm:grid-cols-2">
            <div v-for="item in publishedFields" :key="item.label" class="min-w-0">
              <dt class="text-xs text-muted-foreground">{{ item.label }}</dt>
              <dd class="mt-0.5 whitespace-pre-wrap text-sm break-words">{{ item.value }}</dd>
            </div>
          </dl>
        </template>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
