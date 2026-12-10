<script setup lang="ts">
/**
 * 页面一：批次学生名单（?view=roster&batchId=<uuid>）
 *
 * 顶部展示批次概览与统计；中部是学生名单（服务端分页 + 筛选）；
 * 底部是导入历史，点击某一行进入导入结果详情。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import StatusBadge from '@/components/status-badge.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useListQuery } from '@/composables/use-list-query'
import { useOrganizationOptions } from '@/composables/use-organization-options'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import * as batchesApi from '@/services/api/graduation-batches.api'
import type {
  BatchStudentItem,
  BatchStudentListQuery,
  GraduationBatchDetail,
  StudentImportJobItem,
  StudentImportJobListQuery,
} from '@/services/types/graduation-batch.type'
import { useAuthStore } from '@/stores/auth'
import {
  ArrowLeftIcon,
  FileSpreadsheetIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
  UploadIcon,
  XIcon,
} from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'

import {
  BATCH_STUDENT_STATUS_LABEL,
  BATCH_STUDENT_STATUS_TONE,
  GRADUATION_BATCH_STATUS_LABEL,
  GRADUATION_BATCH_STATUS_TONE,
  STUDENT_IMPORT_STATUS_LABEL,
  STUDENT_IMPORT_STATUS_TONE,
  formatFileSize,
} from '../constants'
import { useBatchView } from '../use-batch-view'

type StudentFilters = Omit<BatchStudentListQuery, 'page' | 'pageSize'>
type JobFilters = Omit<StudentImportJobListQuery, 'page' | 'pageSize'>

const props = defineProps<{ batchId: string }>()

const authStore = useAuthStore()
const { goToBatches, goToImport, goToResult } = useBatchView()
const { options: organizationOptions } = useOrganizationOptions()

const canImport = computed(
  () => authStore.user?.permissions.includes('graduation:batch-student:import') ?? false,
)

// ——————————————————————————————————————————————
// 批次概览
// ——————————————————————————————————————————————

const batch = ref<GraduationBatchDetail | null>(null)
const batchLoading = ref(false)
const batchError = ref('')

async function loadBatch(): Promise<void> {
  batchLoading.value = true
  batchError.value = ''

  try {
    batch.value = await batchesApi.getGraduationBatch(props.batchId)
  } catch (rawError) {
    batch.value = null
    batchError.value = rawError instanceof Error ? rawError.message : '加载批次信息失败'
  } finally {
    batchLoading.value = false
  }
}

// ——————————————————————————————————————————————
// 学生名单
// ——————————————————————————————————————————————

const studentNo = ref('')
const realName = ref('')
const departmentId = ref('ALL')
const majorId = ref('ALL')
const classId = ref('ALL')

const departmentOptions = computed(() =>
  organizationOptions.value.filter((item) => item.type === 'DEPARTMENT'),
)
const majorOptions = computed(() =>
  organizationOptions.value.filter((item) => item.type === 'MAJOR'),
)
const classOptions = computed(() =>
  organizationOptions.value.filter((item) => item.type === 'CLASS'),
)

const studentFilters = (): StudentFilters => ({
  studentNo: studentNo.value.trim() || undefined,
  realName: realName.value.trim() || undefined,
  departmentId: departmentId.value === 'ALL' ? undefined : departmentId.value,
  majorId: majorId.value === 'ALL' ? undefined : majorId.value,
  classId: classId.value === 'ALL' ? undefined : classId.value,
})

const students = useListQuery<BatchStudentItem, StudentFilters>({
  fetcher: (params) => batchesApi.listBatchStudents(props.batchId, params),
  filters: studentFilters,
})

// 模板中直接使用的响应式引用（对象内嵌套的 ref 不会自动解包）
const studentRows = students.rows
const studentTotal = students.total
const studentPage = students.page
const studentPageSize = students.pageSize
const studentLoading = students.loading
const studentError = students.error
const searchStudents = students.search
const reloadStudents = students.reload
const changeStudentPage = students.changePage
const changeStudentPageSize = students.changePageSize

const studentColumns: DataTableColumn[] = [
  { key: 'studentNo', title: '学号', width: '16%' },
  { key: 'realName', title: '姓名', width: '12%' },
  { key: 'departmentName', title: '院系', width: '18%', hideOnMobile: true },
  { key: 'majorName', title: '专业', width: '18%', hideOnMobile: true },
  { key: 'className', title: '班级', width: '16%' },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
  { key: 'joinedAt', title: '加入时间', width: '14%', hideOnMobile: true },
]

function handleSelect(target: 'department' | 'major' | 'class', value: unknown): void {
  const next = String(value ?? 'ALL')

  if (target === 'department') departmentId.value = next
  else if (target === 'major') majorId.value = next
  else classId.value = next

  void searchStudents()
}

function resetFilters(): void {
  studentNo.value = ''
  realName.value = ''
  departmentId.value = 'ALL'
  majorId.value = 'ALL'
  classId.value = 'ALL'
}

function handleResetFilters(): void {
  resetFilters()
  void searchStudents()
}

function handleClearStudentNo(): void {
  studentNo.value = ''
  void searchStudents()
}

function handleClearRealName(): void {
  realName.value = ''
  void searchStudents()
}

const hasActiveFilters = computed(
  () =>
    studentNo.value.trim() !== '' ||
    realName.value.trim() !== '' ||
    departmentId.value !== 'ALL' ||
    majorId.value !== 'ALL' ||
    classId.value !== 'ALL',
)

// ——————————————————————————————————————————————
// 导入历史
// ——————————————————————————————————————————————

const jobs = useListQuery<StudentImportJobItem, JobFilters>({
  fetcher: (params) => batchesApi.listStudentImportJobs(props.batchId, params),
  filters: () => ({}),
  pageSize: 5,
})

const jobRows = jobs.rows
const jobTotal = jobs.total
const jobPage = jobs.page
const jobPageSize = jobs.pageSize
const jobLoading = jobs.loading
const jobError = jobs.error
const reloadJobs = jobs.reload
const changeJobPage = jobs.changePage
const changeJobPageSize = jobs.changePageSize

const jobColumns: DataTableColumn[] = [
  { key: 'fileName', title: '文件名', width: '26%' },
  { key: 'status', title: '状态', width: '12%', align: 'center' },
  { key: 'totalRows', title: '总行数', width: '10%', align: 'center', hideOnMobile: true },
  { key: 'insertedRows', title: '新增', width: '9%', align: 'center' },
  { key: 'skippedRows', title: '跳过', width: '9%', align: 'center' },
  { key: 'invalidRows', title: '异常', width: '9%', align: 'center' },
  { key: 'createdAt', title: '创建时间', width: '15%', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '10%', align: 'center' },
]

function refreshAll(): void {
  void loadBatch()
  void reloadStudents()
  void reloadJobs()
}

function handleOpenJob(row: StudentImportJobItem): void {
  goToResult(row.id, props.batchId)
}

function handleJobRowClick(row: StudentImportJobItem): void {
  handleOpenJob(row)
}

onMounted(() => {
  void loadBatch()
})

// batchId 变化时（同一子视图内切换批次）重新拉取全部数据；
// 首次加载由 useListQuery 的 onMounted 与上面的 loadBatch 负责，避免重复请求。
watch(
  () => props.batchId,
  () => {
    resetFilters()
    void loadBatch()
    void searchStudents()
    void reloadJobs()
  },
)
</script>

<template>
  <BasicPage
    :title="batch?.name ?? '批次学生名单'"
    description="查看该批次的学生名单与导入历史，并发起新的名单导入。"
  >
    <template #actions>
      <Button variant="ghost" @click="goToBatches">
        <ArrowLeftIcon />
        返回批次列表
      </Button>
      <Button variant="outline" :disabled="batchLoading" @click="refreshAll">
        <RefreshCwIcon />
        刷新
      </Button>
      <Button
        v-if="canImport"
        :disabled="batch !== null && !batch.importable"
        @click="goToImport(props.batchId)"
      >
        <UploadIcon />
        导入名单
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <!-- 批次概览 -->
      <Card>
        <CardHeader>
          <CardTitle class="text-base">批次概览</CardTitle>
          <CardDescription>批次基础信息与名单匹配情况。</CardDescription>
        </CardHeader>

        <CardContent>
          <div v-if="batchLoading" class="flex flex-col gap-3">
            <Skeleton class="h-4 w-1/3" />
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-20 w-full" />
          </div>

          <Alert v-else-if="batchError" variant="destructive">
            <TriangleAlertIcon />
            <AlertDescription>{{ batchError }}</AlertDescription>
          </Alert>

          <div v-else-if="batch" class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center gap-2">
              <StatusBadge
                :label="GRADUATION_BATCH_STATUS_LABEL[batch.status]"
                :tone="GRADUATION_BATCH_STATUS_TONE[batch.status]"
              />
              <span class="font-mono text-xs text-muted-foreground">{{ batch.code }}</span>
              <span class="text-xs text-muted-foreground">{{ batch.academicYear }} 学年</span>
            </div>

            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">批次学生总数</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ batch.studentCount }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">已匹配（有效）</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">
                  {{ batch.activeStudentCount }}
                </p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">开始时间</p>
                <p class="mt-1 text-sm font-medium">{{ formatDateTime(batch.startAt) }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">结束时间</p>
                <p class="mt-1 text-sm font-medium">{{ formatDateTime(batch.endAt) }}</p>
              </div>
            </div>

            <p v-if="!batch.importable" class="text-xs text-muted-foreground">
              当前状态不允许导入名单，仅「草稿 / 待开始 / 进行中」的批次可以导入。
            </p>
          </div>
        </CardContent>
      </Card>

      <!-- 学生名单 -->
      <Card>
        <CardHeader>
          <CardTitle class="text-base">学生名单</CardTitle>
          <CardDescription>支持按学号、姓名与组织归属筛选。</CardDescription>
        </CardHeader>

        <CardContent class="flex flex-col gap-4">
          <div class="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
            <div class="flex flex-col gap-1.5 lg:w-48">
              <Label for="roster-student-no" class="text-xs">学号</Label>
              <div class="relative">
                <SearchIcon
                  class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="roster-student-no"
                  :model-value="studentNo"
                  class="pr-8 pl-9"
                  placeholder="精确或模糊匹配"
                  @update:model-value="studentNo = String($event)"
                  @keyup.enter="searchStudents"
                />
                <button
                  v-if="studentNo"
                  type="button"
                  class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                  aria-label="清空学号"
                  @click="handleClearStudentNo"
                >
                  <XIcon class="size-3.5" />
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-1.5 lg:w-48">
              <Label for="roster-real-name" class="text-xs">姓名</Label>
              <div class="relative">
                <SearchIcon
                  class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="roster-real-name"
                  :model-value="realName"
                  class="pr-8 pl-9"
                  placeholder="精确或模糊匹配"
                  @update:model-value="realName = String($event)"
                  @keyup.enter="searchStudents"
                />
                <button
                  v-if="realName"
                  type="button"
                  class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                  aria-label="清空姓名"
                  @click="handleClearRealName"
                >
                  <XIcon class="size-3.5" />
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-1.5 lg:w-52">
              <Label class="text-xs">院系</Label>
              <Select
                :model-value="departmentId"
                @update:model-value="handleSelect('department', $event)"
              >
                <SelectTrigger class="w-full" aria-label="院系">
                  <SelectValue placeholder="全部院系" />
                </SelectTrigger>
                <SelectContent class="max-h-64">
                  <SelectItem value="ALL">全部院系</SelectItem>
                  <SelectItem
                    v-for="option in departmentOptions"
                    :key="option.id"
                    :value="option.id"
                  >
                    {{ option.path }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex flex-col gap-1.5 lg:w-52">
              <Label class="text-xs">专业</Label>
              <Select :model-value="majorId" @update:model-value="handleSelect('major', $event)">
                <SelectTrigger class="w-full" aria-label="专业">
                  <SelectValue placeholder="全部专业" />
                </SelectTrigger>
                <SelectContent class="max-h-64">
                  <SelectItem value="ALL">全部专业</SelectItem>
                  <SelectItem v-for="option in majorOptions" :key="option.id" :value="option.id">
                    {{ option.path }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex flex-col gap-1.5 lg:w-52">
              <Label class="text-xs">班级</Label>
              <Select :model-value="classId" @update:model-value="handleSelect('class', $event)">
                <SelectTrigger class="w-full" aria-label="班级">
                  <SelectValue placeholder="全部班级" />
                </SelectTrigger>
                <SelectContent class="max-h-64">
                  <SelectItem value="ALL">全部班级</SelectItem>
                  <SelectItem v-for="option in classOptions" :key="option.id" :value="option.id">
                    {{ option.path }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex items-center gap-2">
              <Button @click="searchStudents">
                <SearchIcon />
                查询
              </Button>
              <Button variant="ghost" :disabled="!hasActiveFilters" @click="handleResetFilters">
                重置筛选
              </Button>
            </div>
          </div>

          <DataTable
            :columns="studentColumns"
            :rows="studentRows"
            :loading="studentLoading"
            :error="studentError"
            :total="studentTotal"
            :page="studentPage"
            :page-size="studentPageSize"
            table-class="table-fixed"
            cell-class="px-3"
            empty-title="该批次暂无学生"
            empty-description="可以通过「导入名单」批量导入学生，或调整筛选条件后重试。"
            @update:page="changeStudentPage"
            @update:page-size="changeStudentPageSize"
          >
            <template #cell-studentNo="{ row }">
              <span class="font-mono text-xs">{{ row.studentNo }}</span>
            </template>

            <template #cell-realName="{ row }">
              <span class="font-medium">{{ row.realName }}</span>
            </template>

            <template #cell-departmentName="{ row }">
              <span class="text-muted-foreground">{{ orPlaceholder(row.departmentName) }}</span>
            </template>

            <template #cell-majorName="{ row }">
              <span class="text-muted-foreground">{{ orPlaceholder(row.majorName) }}</span>
            </template>

            <template #cell-className="{ row }">
              <span class="text-muted-foreground">{{ orPlaceholder(row.className) }}</span>
            </template>

            <template #cell-status="{ row }">
              <StatusBadge
                :label="BATCH_STUDENT_STATUS_LABEL[row.status]"
                :tone="BATCH_STUDENT_STATUS_TONE[row.status]"
                size="sm"
              />
            </template>

            <template #cell-joinedAt="{ row }">
              <span class="text-muted-foreground">{{ formatDateTime(row.joinedAt) }}</span>
            </template>
          </DataTable>
        </CardContent>
      </Card>

      <!-- 导入历史 -->
      <Card>
        <CardHeader>
          <CardTitle class="text-base">导入历史</CardTitle>
          <CardDescription>点击任意一行查看该次导入的结果详情与错误明细。</CardDescription>
        </CardHeader>

        <CardContent>
          <DataTable
            :columns="jobColumns"
            :rows="jobRows"
            :loading="jobLoading"
            :error="jobError"
            :total="jobTotal"
            :page="jobPage"
            :page-size="jobPageSize"
            table-class="table-fixed"
            cell-class="px-3"
            clickable
            empty-title="暂无导入记录"
            empty-description="使用「导入名单」上传 Excel 或 CSV 后，这里会显示导入任务。"
            @update:page="changeJobPage"
            @update:page-size="changeJobPageSize"
            @row-click="handleJobRowClick"
          >
            <template #cell-fileName="{ row }">
              <div class="flex min-w-0 items-center gap-2">
                <FileSpreadsheetIcon class="size-4 shrink-0 text-muted-foreground" />
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium" :title="row.fileName">
                    {{ row.fileName }}
                  </p>
                  <p class="text-[11px] text-muted-foreground">
                    {{ formatFileSize(row.fileSizeBytes) }}
                  </p>
                </div>
              </div>
            </template>

            <template #cell-status="{ row }">
              <StatusBadge
                :label="STUDENT_IMPORT_STATUS_LABEL[row.status]"
                :tone="STUDENT_IMPORT_STATUS_TONE[row.status]"
                size="sm"
              />
            </template>

            <template #cell-totalRows="{ row }">
              <span class="tabular-nums">{{ row.totalRows }}</span>
            </template>

            <template #cell-insertedRows="{ row }">
              <span class="tabular-nums">{{ row.insertedRows }}</span>
            </template>

            <template #cell-skippedRows="{ row }">
              <span class="tabular-nums">{{ row.skippedRows }}</span>
            </template>

            <template #cell-invalidRows="{ row }">
              <span class="tabular-nums">{{ row.invalidRows }}</span>
            </template>

            <template #cell-createdAt="{ row }">
              <span class="text-muted-foreground">{{ formatDateTime(row.createdAt) }}</span>
            </template>

            <template #cell-actions="{ row }">
              <div class="flex justify-center" @click.stop>
                <Button variant="ghost" size="sm" @click="handleOpenJob(row)">查看详情</Button>
              </div>
            </template>
          </DataTable>
        </CardContent>
      </Card>
    </div>
  </BasicPage>
</template>
