<script setup lang="ts">
/**
 * 页面三：导入结果详情（?view=result&jobId=<uuid>）
 *
 * 展示任务元信息、文件信息、统计结果与错误明细（复用 /rows 分页接口）。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useListQuery } from '@/composables/use-list-query'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import * as batchesApi from '@/services/api/graduation-batches.api'
import type {
  StudentImportJobDetail,
  StudentImportRowItem,
  StudentImportRowListQuery,
  StudentImportRowStatus,
} from '@/services/types/graduation-batch.type'
import { ArrowLeftIcon, DownloadIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'

import {
  STORAGE_PROVIDER_LABEL,
  STUDENT_IMPORT_ROW_STATUS_LABEL,
  STUDENT_IMPORT_ROW_STATUS_TONE,
  STUDENT_IMPORT_STATUS_LABEL,
  STUDENT_IMPORT_STATUS_TONE,
  formatFileSize,
} from '../constants'
import { useBatchView } from '../use-batch-view'

type RowFilters = Omit<StudentImportRowListQuery, 'page' | 'pageSize'>
type RowTab = 'ALL' | StudentImportRowStatus

const props = defineProps<{ jobId: string }>()

const { goToBatches, goToRoster } = useBatchView()

// ——————————————————————————————————————————————
// 任务详情
// ——————————————————————————————————————————————

const job = ref<StudentImportJobDetail | null>(null)
const jobLoading = ref(false)
const jobError = ref('')
const downloadingReport = ref(false)

async function loadJob(): Promise<void> {
  jobLoading.value = true
  jobError.value = ''

  try {
    job.value = await batchesApi.getStudentImportJob(props.jobId)
  } catch (rawError) {
    job.value = null
    jobError.value = rawError instanceof Error ? rawError.message : '加载导入任务失败'
  } finally {
    jobLoading.value = false
  }
}

// ——————————————————————————————————————————————
// 错误明细（/rows 分页）
// ——————————————————————————————————————————————

const rowTab = ref<RowTab>('ALL')

const rowFilters = (): RowFilters => ({
  status: rowTab.value === 'ALL' ? undefined : rowTab.value,
})

const rowsQuery = useListQuery<StudentImportRowItem, RowFilters>({
  fetcher: (params) => batchesApi.listStudentImportRows(props.jobId, params),
  filters: rowFilters,
  immediate: false,
})

const rowList = rowsQuery.rows
const rowTotal = rowsQuery.total
const rowPage = rowsQuery.page
const rowPageSize = rowsQuery.pageSize
const rowLoading = rowsQuery.loading
const rowError = rowsQuery.error
const searchRows = rowsQuery.search
const reloadRows = rowsQuery.reload
const changeRowPage = rowsQuery.changePage
const changeRowPageSize = rowsQuery.changePageSize

const rowColumns: DataTableColumn[] = [
  { key: 'rowNumber', title: '物理行号', width: '10%', align: 'center' },
  { key: 'studentNo', title: '学号', width: '16%' },
  { key: 'realName', title: '姓名', width: '12%' },
  { key: 'departmentCode', title: '学院编码', width: '13%', hideOnMobile: true },
  { key: 'majorCode', title: '专业编码', width: '13%', hideOnMobile: true },
  { key: 'classCode', title: '班级编码', width: '13%', hideOnMobile: true },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
  { key: 'errorMessage', title: '错误原因', width: '13%' },
]

function handleRowTabChange(value: unknown): void {
  rowTab.value = String(value ?? 'ALL') as RowTab
  void searchRows()
}

async function handleDownloadErrorReport(): Promise<void> {
  if (downloadingReport.value) return

  downloadingReport.value = true

  try {
    await batchesApi.downloadStudentImportErrorReport(props.jobId)
  } catch (rawError) {
    toast.error(rawError instanceof Error ? rawError.message : '下载错误报告失败')
  } finally {
    downloadingReport.value = false
  }
}

function refreshAll(): void {
  void loadJob()
  void reloadRows()
}

const backBatchId = computed(() => job.value?.batchId ?? '')

watch(
  () => props.jobId,
  () => {
    rowTab.value = 'ALL'
    void loadJob()
    void searchRows()
  },
  { immediate: true },
)
</script>

<template>
  <BasicPage title="导入结果详情" description="查看该次名单导入的任务信息、统计结果与错误明细。">
    <template #actions>
      <Button variant="ghost" @click="goToBatches">
        <ArrowLeftIcon />
        返回批次列表
      </Button>
      <Button v-if="backBatchId" variant="outline" @click="goToRoster(backBatchId)">
        返回名单
      </Button>
      <RefreshButton :disabled="jobLoading" @click="refreshAll" />
      <Button :disabled="downloadingReport" @click="handleDownloadErrorReport">
        <Spinner v-if="downloadingReport" />
        <DownloadIcon v-else />
        下载错误报告
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle class="text-base">任务信息</CardTitle>
          <CardDescription>任务 ID、文件信息与操作记录。</CardDescription>
        </CardHeader>

        <CardContent>
          <div v-if="jobLoading" class="flex flex-col gap-3">
            <Skeleton class="h-4 w-1/3" />
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-24 w-full" />
          </div>

          <Alert v-else-if="jobError" variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>加载失败</AlertTitle>
            <AlertDescription>{{ jobError }}</AlertDescription>
          </Alert>

          <div v-else-if="job" class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center gap-2">
              <StatusBadge
                :label="STUDENT_IMPORT_STATUS_LABEL[job.status]"
                :tone="STUDENT_IMPORT_STATUS_TONE[job.status]"
              />
              <span class="font-mono text-xs text-muted-foreground">{{ job.id }}</span>
            </div>

            <Alert v-if="job.errorMessage" variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>任务错误</AlertTitle>
              <AlertDescription>{{ job.errorMessage }}</AlertDescription>
            </Alert>

            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">总记录</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.totalRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">成功</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.insertedRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">跳过</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.skippedRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">失败</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.invalidRows }}</p>
              </div>
            </div>

            <Separator />

            <dl class="grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-3">
              <dt class="text-muted-foreground">任务 ID</dt>
              <dd class="font-mono text-xs sm:col-span-2">{{ job.id }}</dd>

              <dt class="text-muted-foreground">文件名称</dt>
              <dd class="break-all sm:col-span-2">{{ job.fileName }}</dd>

              <dt class="text-muted-foreground">文件大小</dt>
              <dd class="sm:col-span-2">{{ formatFileSize(job.fileSizeBytes) }}</dd>

              <dt class="text-muted-foreground">SHA-256</dt>
              <dd class="break-all font-mono text-xs sm:col-span-2">
                {{ orPlaceholder(job.fileSha256) }}
              </dd>

              <dt class="text-muted-foreground">Storage Provider</dt>
              <dd class="sm:col-span-2">{{ STORAGE_PROVIDER_LABEL[job.provider] }}</dd>

              <dt class="text-muted-foreground">操作人 ID</dt>
              <dd class="font-mono text-xs sm:col-span-2">{{ job.createdById }}</dd>

              <dt class="text-muted-foreground">创建时间</dt>
              <dd class="sm:col-span-2">{{ formatDateTime(job.createdAt) }}</dd>

              <dt class="text-muted-foreground">解析时间</dt>
              <dd class="sm:col-span-2">{{ formatDateTime(job.previewedAt) }}</dd>

              <dt class="text-muted-foreground">确认时间</dt>
              <dd class="sm:col-span-2">{{ formatDateTime(job.confirmedAt) }}</dd>

              <dt class="text-muted-foreground">完成时间</dt>
              <dd class="sm:col-span-2">{{ formatDateTime(job.completedAt) }}</dd>

              <dt class="text-muted-foreground">工作表</dt>
              <dd class="sm:col-span-2">
                <span v-if="job.sheetNames.length">{{ job.sheetNames.join('、') }}</span>
                <span v-else class="text-muted-foreground">—</span>
              </dd>
            </dl>

            <template v-if="job.parseErrors.length">
              <Separator />
              <div class="flex flex-col gap-2">
                <p class="text-sm font-medium">解析错误（{{ job.parseErrors.length }}）</p>
                <ul
                  v-auto-animate="{ duration: 180, easing: 'ease-out' }"
                  class="flex max-h-64 flex-col gap-2 overflow-y-auto"
                >
                  <li
                    v-for="(item, index) in job.parseErrors"
                    :key="`${item.code}-${index}`"
                    class="rounded-md border p-2.5 text-xs"
                  >
                    <p class="font-mono text-[11px] text-muted-foreground">
                      {{ item.code }}
                      <span v-if="item.rowNumber !== null"> · 第 {{ item.rowNumber }} 行</span>
                    </p>
                    <p class="mt-1 text-sm">{{ item.message }}</p>
                  </li>
                </ul>
              </div>
            </template>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">错误明细</CardTitle>
          <CardDescription>按状态筛选该次导入的每一行记录。</CardDescription>
        </CardHeader>

        <CardContent class="flex flex-col gap-4">
          <Tabs :model-value="rowTab" @update:model-value="handleRowTabChange">
            <TabsList>
              <TabsTrigger value="ALL">全部</TabsTrigger>
              <TabsTrigger value="INVALID">异常</TabsTrigger>
              <TabsTrigger value="EXISTING">已存在</TabsTrigger>
              <TabsTrigger value="VALID">有效</TabsTrigger>
            </TabsList>
          </Tabs>

          <DataTable
            :columns="rowColumns"
            :rows="rowList"
            :loading="rowLoading"
            :error="rowError"
            :total="rowTotal"
            :page="rowPage"
            :page-size="rowPageSize"
            table-class="table-fixed"
            cell-class="px-3"
            empty-title="没有符合条件的记录"
            empty-description="该次导入没有产生对应状态的行记录。"
            @update:page="changeRowPage"
            @update:page-size="changeRowPageSize"
          >
            <template #cell-rowNumber="{ row }">
              <span class="tabular-nums text-muted-foreground">{{ row.rowNumber }}</span>
            </template>

            <template #cell-studentNo="{ row }">
              <span class="font-mono text-xs">{{ row.studentNo }}</span>
            </template>

            <template #cell-realName="{ row }">
              <span class="font-medium">{{ orPlaceholder(row.realName) }}</span>
            </template>

            <template #cell-departmentCode="{ row }">
              <span class="font-mono text-xs text-muted-foreground">
                {{ orPlaceholder(row.departmentCode) }}
              </span>
            </template>

            <template #cell-majorCode="{ row }">
              <span class="font-mono text-xs text-muted-foreground">
                {{ orPlaceholder(row.majorCode) }}
              </span>
            </template>

            <template #cell-classCode="{ row }">
              <span class="font-mono text-xs text-muted-foreground">
                {{ orPlaceholder(row.classCode) }}
              </span>
            </template>

            <template #cell-status="{ row }">
              <StatusBadge
                :label="STUDENT_IMPORT_ROW_STATUS_LABEL[row.status]"
                :tone="STUDENT_IMPORT_ROW_STATUS_TONE[row.status]"
                size="sm"
              />
            </template>

            <template #cell-errorMessage="{ row }">
              <span v-if="row.errorMessage" class="text-xs text-destructive">
                <span v-if="row.errorCode" class="font-mono text-[11px]">
                  {{ row.errorCode }} ·
                </span>
                {{ row.errorMessage }}
              </span>
              <span v-else class="text-xs text-muted-foreground">—</span>
            </template>
          </DataTable>
        </CardContent>
      </Card>
    </div>
  </BasicPage>
</template>
