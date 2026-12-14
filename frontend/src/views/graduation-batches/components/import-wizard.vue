<script setup lang="ts">
/**
 * 页面二：学生名单导入向导（?view=import&batchId=<uuid>）
 *
 * 四步：上传文件 → 解析校验 → 数据预览 → 确认导入。
 * StepperTrigger 全部禁用点击，只能通过底部按钮按顺序推进。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import StatusBadge from '@/components/status-badge.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/ui/stepper'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useListQuery } from '@/composables/use-list-query'
import { formatDateTime } from '@/lib/format'
import * as batchesApi from '@/services/api/graduation-batches.api'
import type { ImportRowEdit } from '@/services/api/import-center.api'
import type {
  GraduationBatchDetail,
  StudentImportJobDetail,
  StudentImportRowItem,
  StudentImportRowListQuery,
  StudentImportRowStatus,
  StudentImportTemplateFormat,
} from '@/services/types/graduation-batch.type'
import { useAuthStore } from '@/stores/auth'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
  UploadIcon,
  XIcon,
} from '@lucide/vue'
import { isCancel } from 'axios'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'

import {
  STUDENT_IMPORT_ROW_STATUS_LABEL,
  STUDENT_IMPORT_ROW_STATUS_TONE,
  STUDENT_IMPORT_STATUS_LABEL,
  STUDENT_IMPORT_STATUS_TONE,
  formatFileSize,
} from '../constants'
import { useBatchView } from '../use-batch-view'

type RowFilters = Omit<StudentImportRowListQuery, 'page' | 'pageSize'>
type RowTab = 'ALL' | StudentImportRowStatus
type WizardStep = 1 | 2 | 3 | 4

/** 前端只做提示，真正的体积与类型限制由后端校验 */
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
const ACCEPTED_EXTENSIONS = ['.xlsx', '.csv']

const steps: Array<{ step: WizardStep; title: string }> = [
  { step: 1, title: '上传文件' },
  { step: 2, title: '解析校验' },
  { step: 3, title: '数据预览' },
  { step: 4, title: '确认导入' },
]

const props = defineProps<{ batchId: string }>()

const authStore = useAuthStore()
const { goToBatches, goToRoster, goToResult } = useBatchView()

const canImport = computed(
  () => authStore.user?.permissions.includes('graduation:batch-student:import') ?? false,
)

// ——————————————————————————————————————————————
// 批次信息
// ——————————————————————————————————————————————

const batch = ref<GraduationBatchDetail | null>(null)
const batchLoading = ref(false)

async function loadBatch(): Promise<void> {
  batchLoading.value = true

  try {
    batch.value = await batchesApi.getGraduationBatch(props.batchId)
  } catch (rawError) {
    batch.value = null
    toast.error(rawError instanceof Error ? rawError.message : '加载批次信息失败')
  } finally {
    batchLoading.value = false
  }
}

// ——————————————————————————————————————————————
// 步骤与任务
// ——————————————————————————————————————————————

const currentStep = ref<WizardStep>(1)
const job = ref<StudentImportJobDetail | null>(null)
const jobId = computed(() => job.value?.id ?? '')

const uploading = ref(false)
const uploadProgress = ref(0)
const confirming = ref(false)
const cancelling = ref(false)
const downloadingTemplate = ref<StudentImportTemplateFormat | null>(null)
const downloadingReport = ref(false)

let uploadAbort: AbortController | null = null

// ——————————————————————————————————————————————
// 步骤 1：选择文件
// ——————————————————————————————————————————————

const fileInputRef = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const dragActive = ref(false)

const fileSizeWarning = computed(() => {
  const file = selectedFile.value

  return file ? file.size > MAX_FILE_SIZE_BYTES : false
})

function isAcceptedFile(file: File): boolean {
  const name = file.name.toLowerCase()

  return ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))
}

function pickFile(file: File | null | undefined): void {
  if (!file) return

  if (!isAcceptedFile(file)) {
    toast.error('仅支持 .xlsx 或 .csv 格式的文件')

    return
  }

  selectedFile.value = file
}

function handleFileChange(event: Event): void {
  const input = event.target as HTMLInputElement

  pickFile(input.files?.[0])
  // 允许重复选择同一个文件
  input.value = ''
}

function handleDragOver(event: DragEvent): void {
  event.preventDefault()
  dragActive.value = true
}

function handleDragLeave(event: DragEvent): void {
  event.preventDefault()
  dragActive.value = false
}

function handleDrop(event: DragEvent): void {
  event.preventDefault()
  dragActive.value = false
  pickFile(event.dataTransfer?.files?.[0])
}

function openFilePicker(): void {
  fileInputRef.value?.click()
}

function clearFile(): void {
  selectedFile.value = null
}

async function handleDownloadTemplate(format: StudentImportTemplateFormat): Promise<void> {
  if (downloadingTemplate.value) return

  downloadingTemplate.value = format

  try {
    await batchesApi.downloadStudentImportTemplate(props.batchId, format)
  } catch (rawError) {
    toast.error(rawError instanceof Error ? rawError.message : '下载模板失败')
  } finally {
    downloadingTemplate.value = null
  }
}

// ——————————————————————————————————————————————
// 步骤 1 → 2：上传并解析
// ——————————————————————————————————————————————

async function handleUpload(): Promise<void> {
  const file = selectedFile.value

  if (!file || uploading.value) return

  uploading.value = true
  uploadProgress.value = 0
  uploadAbort = new AbortController()

  try {
    const preview = await batchesApi.previewStudentImport(props.batchId, file, {
      signal: uploadAbort.signal,
      onProgress: (percent) => {
        uploadProgress.value = percent
      },
    })

    job.value = preview.job
    uploadProgress.value = 100
    toast.success('文件已上传并完成解析校验')
    currentStep.value = 2
  } catch (rawError) {
    if (isCancel(rawError)) {
      toast.info('已取消上传')

      return
    }

    toast.error(rawError instanceof Error ? rawError.message : '上传失败，请稍后重试')
  } finally {
    uploading.value = false
    uploadAbort = null
  }
}

function handleAbortUpload(): void {
  uploadAbort?.abort()
}

// ——————————————————————————————————————————————
// 步骤 3：数据预览（走后端 /rows 分页）
// ——————————————————————————————————————————————

const rowTab = ref<RowTab>('ALL')

const rowFilters = (): RowFilters => ({
  status: rowTab.value === 'ALL' ? undefined : rowTab.value,
})

const rowsQuery = useListQuery<StudentImportRowItem, RowFilters>({
  fetcher: (params) => batchesApi.listStudentImportRows(jobId.value, params),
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
const changeRowPage = rowsQuery.changePage
const changeRowPageSize = rowsQuery.changePageSize

const revalidating = ref(false)
/** 未提交的单元格改动：rowId -> { rowNumber, values } */
const edits = ref<Map<string, { rowNumber: number; values: Record<string, string> }>>(new Map())

function cellValue(row: StudentImportRowItem, key: keyof StudentImportRowItem): string {
  const edited = edits.value.get(row.id)?.values[key as string]

  if (edited !== undefined) return edited

  const value = row[key]

  return value === null || value === undefined ? '' : String(value)
}

function isEdited(row: StudentImportRowItem, key: string): boolean {
  return edits.value.get(row.id)?.values[key] !== undefined
}

function setCellEdit(row: StudentImportRowItem, key: string, value: string): void {
  const existing = edits.value.get(row.id) ?? { rowNumber: row.rowNumber, values: {} }

  existing.values[key] = value
  edits.value.set(row.id, existing)
}

async function handleRevalidate(): Promise<void> {
  if (!jobId.value || revalidating.value || edits.value.size === 0) return

  revalidating.value = true

  const payload: ImportRowEdit[] = [...edits.value.values()].map((item) => ({
    rowNumber: item.rowNumber,
    values: item.values,
  }))

  try {
    const result = await batchesApi.updateStudentImportRows(
      jobId.value,
      job.value?.version ?? 0,
      payload,
    )

    job.value = result.job
    edits.value.clear()
    await searchRows()
    toast.success(`已保存 ${payload.length} 行改动并重新校验`)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存改动失败')
  } finally {
    revalidating.value = false
  }
}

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
  const next = String(value ?? 'ALL') as RowTab

  rowTab.value = next
  void searchRows()
}

function goToPreview(): void {
  currentStep.value = 3
  rowTab.value = 'ALL'
  void searchRows()
}

async function handleDownloadErrorReport(): Promise<void> {
  if (!jobId.value || downloadingReport.value) return

  downloadingReport.value = true

  try {
    await batchesApi.downloadStudentImportErrorReport(jobId.value)
  } catch (rawError) {
    toast.error(rawError instanceof Error ? rawError.message : '下载错误报告失败')
  } finally {
    downloadingReport.value = false
  }
}

// ——————————————————————————————————————————————
// 步骤 4：确认 / 取消
// ——————————————————————————————————————————————

const canConfirm = computed(() => job.value?.status === 'PREVIEWED')

async function handleConfirm(): Promise<void> {
  const id = jobId.value

  if (!id || confirming.value) return
  if (edits.value.size > 0) {
    toast.error('请先保存改动并重新校验，再确认导入')
    return
  }

  confirming.value = true

  try {
    await batchesApi.confirmStudentImport(id)
    toast.success('名单导入已完成')
    goToResult(id, props.batchId)
  } catch (rawError) {
    toast.error(rawError instanceof Error ? rawError.message : '确认导入失败')
  } finally {
    confirming.value = false
  }
}

async function handleCancelJob(): Promise<void> {
  const id = jobId.value

  if (!id || cancelling.value) return

  cancelling.value = true

  try {
    await batchesApi.cancelStudentImport(id)
    toast.success('导入任务已取消')
    goToRoster(props.batchId)
  } catch (rawError) {
    toast.error(rawError instanceof Error ? rawError.message : '取消任务失败')
  } finally {
    cancelling.value = false
  }
}

function handleRestart(): void {
  job.value = null
  edits.value.clear()
  selectedFile.value = null
  uploadProgress.value = 0
  currentStep.value = 1
}

onMounted(() => {
  void loadBatch()
})

onBeforeUnmount(() => {
  uploadAbort?.abort()
})
</script>

<template>
  <BasicPage
    :title="batch?.name ? `导入名单 · ${batch.name}` : '导入名单'"
    description="上传 Excel 或 CSV 名单文件，解析校验无误后确认导入到当前批次。"
  >
    <template #actions>
      <Button variant="ghost" @click="goToRoster(props.batchId)">
        <ArrowLeftIcon />
        返回名单
      </Button>
      <Button variant="outline" :disabled="batchLoading" @click="loadBatch">
        <RefreshCwIcon />
        刷新批次
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <Alert v-if="batch && !batch.importable" variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>当前批次不可导入</AlertTitle>
        <AlertDescription>
          仅「草稿 / 待开始 / 进行中」的批次允许导入名单，请先确认批次状态。
        </AlertDescription>
      </Alert>

      <Alert v-if="!canImport" variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>缺少导入权限</AlertTitle>
        <AlertDescription>当前账号没有「graduation:batch-student:import」权限。</AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">导入向导</CardTitle>
          <CardDescription>按顺序完成四个步骤，步骤不可点击跳转。</CardDescription>
        </CardHeader>

        <CardContent class="flex flex-col gap-5">
          <Stepper :model-value="currentStep" class="w-full py-1">
            <StepperItem
              v-for="(item, index) in steps"
              :key="item.step"
              :step="item.step"
              class="min-w-0 flex-1"
            >
              <StepperTrigger class="pointer-events-none w-full" aria-disabled="true" tabindex="-1">
                <StepperIndicator class="size-7 text-[11px]">{{ item.step }}</StepperIndicator>
                <StepperTitle
                  class="max-w-20 truncate text-[11px] font-medium text-muted-foreground"
                >
                  {{ item.title }}
                </StepperTitle>
              </StepperTrigger>
              <StepperSeparator
                v-if="index < steps.length - 1"
                class="mt-3.5 h-px flex-1 self-start"
              />
            </StepperItem>
          </Stepper>

          <Separator />

          <!-- 步骤 1：上传文件 -->
          <section v-if="currentStep === 1" class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm text-muted-foreground">下载模板：</span>
              <Button
                variant="outline"
                size="sm"
                :disabled="downloadingTemplate !== null"
                @click="handleDownloadTemplate('xlsx')"
              >
                <Spinner v-if="downloadingTemplate === 'xlsx'" />
                <DownloadIcon v-else />
                Excel 模板（.xlsx）
              </Button>
              <Button
                variant="outline"
                size="sm"
                :disabled="downloadingTemplate !== null"
                @click="handleDownloadTemplate('csv')"
              >
                <Spinner v-if="downloadingTemplate === 'csv'" />
                <DownloadIcon v-else />
                CSV 模板（.csv）
              </Button>
            </div>

            <div
              class="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-8 text-center transition-colors"
              :class="dragActive ? 'border-primary bg-primary/5' : 'border-border bg-muted/20'"
              @dragover="handleDragOver"
              @dragleave="handleDragLeave"
              @drop="handleDrop"
            >
              <FileSpreadsheetIcon class="size-8 text-muted-foreground" />
              <div class="flex flex-col gap-1">
                <p class="text-sm font-medium">把文件拖到这里，或点击选择文件</p>
                <p class="text-xs text-muted-foreground">
                  仅支持 .xlsx / .csv；建议单个文件不超过 5MB（仅提示，实际限制以后端为准）。
                </p>
              </div>
              <input
                ref="fileInputRef"
                type="file"
                class="hidden"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                @change="handleFileChange"
              />
              <Button variant="outline" size="sm" :disabled="uploading" @click="openFilePicker">
                <UploadIcon />
                选择文件
              </Button>
            </div>

            <div
              v-if="selectedFile"
              class="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
            >
              <div class="flex min-w-0 items-center gap-2">
                <FileSpreadsheetIcon class="size-4 shrink-0 text-muted-foreground" />
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium" :title="selectedFile.name">
                    {{ selectedFile.name }}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    {{ formatFileSize(selectedFile.size) }}
                  </p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="移除文件"
                :disabled="uploading"
                @click="clearFile"
              >
                <XIcon />
              </Button>
            </div>

            <Alert v-if="fileSizeWarning" variant="destructive">
              <TriangleAlertIcon />
              <AlertDescription>
                文件超过 5MB，可能被后端拒绝；建议拆分后再上传。
              </AlertDescription>
            </Alert>

            <div v-if="uploading" class="flex flex-col gap-2">
              <Progress :model-value="uploadProgress" />
              <p class="text-xs text-muted-foreground">上传中 {{ uploadProgress }}%</p>
            </div>

            <div class="flex flex-wrap items-center justify-end gap-2">
              <Button v-if="uploading" variant="outline" @click="handleAbortUpload">
                取消上传
              </Button>
              <Button
                :disabled="!selectedFile || uploading || !canImport || batch?.importable === false"
                @click="handleUpload"
              >
                <Spinner v-if="uploading" />
                <UploadIcon v-else />
                上传并解析
              </Button>
            </div>
          </section>

          <!-- 步骤 2：解析校验 -->
          <section v-else-if="currentStep === 2 && job" class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center gap-2">
              <StatusBadge
                :label="STUDENT_IMPORT_STATUS_LABEL[job.status]"
                :tone="STUDENT_IMPORT_STATUS_TONE[job.status]"
              />
              <span class="text-sm text-muted-foreground">{{ job.fileName }}</span>
              <span class="text-xs text-muted-foreground">
                {{ formatFileSize(job.fileSizeBytes) }}
              </span>
            </div>

            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">总行数</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.totalRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">有效</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.validRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">已存在</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.existingRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">异常</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.invalidRows }}</p>
              </div>
            </div>

            <div class="flex flex-col gap-2">
              <p class="text-sm font-medium">工作表（{{ job.sheetNames.length }}）</p>
              <div v-if="job.sheetNames.length" class="flex flex-wrap gap-2">
                <span
                  v-for="sheet in job.sheetNames"
                  :key="sheet"
                  class="rounded-md border bg-muted/40 px-2 py-1 text-xs"
                >
                  {{ sheet }}
                </span>
              </div>
              <p v-else class="text-xs text-muted-foreground">后端未返回工作表信息。</p>
            </div>

            <Alert v-if="job.errorMessage" variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>解析失败</AlertTitle>
              <AlertDescription>{{ job.errorMessage }}</AlertDescription>
            </Alert>

            <div class="flex flex-col gap-2">
              <p class="text-sm font-medium">解析错误（{{ job.parseErrors.length }}）</p>
              <p v-if="job.parseErrors.length === 0" class="text-xs text-muted-foreground">
                没有整表级解析错误。
              </p>
              <ul v-else class="flex max-h-64 flex-col gap-2 overflow-y-auto">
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

            <div class="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" @click="handleRestart">重新选择文件</Button>
              <Button @click="goToPreview">
                下一步：数据预览
                <ArrowRightIcon />
              </Button>
            </div>
          </section>

          <!-- 步骤 3：数据预览 -->
          <section v-else-if="currentStep === 3 && job" class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <Tabs :model-value="rowTab" @update:model-value="handleRowTabChange">
                <TabsList>
                  <TabsTrigger value="ALL">全部（{{ job.totalRows }}）</TabsTrigger>
                  <TabsTrigger value="VALID">有效（{{ job.validRows }}）</TabsTrigger>
                  <TabsTrigger value="EXISTING">已存在（{{ job.existingRows }}）</TabsTrigger>
                  <TabsTrigger value="INVALID">异常（{{ job.invalidRows }}）</TabsTrigger>
                </TabsList>
              </Tabs>

              <Button
                variant="outline"
                size="sm"
                :disabled="downloadingReport"
                @click="handleDownloadErrorReport"
              >
                <Spinner v-if="downloadingReport" />
                <DownloadIcon v-else />
                下载错误报告
              </Button>
              <Button
                variant="outline"
                size="sm"
                :disabled="revalidating || edits.size === 0"
                @click="handleRevalidate"
              >
                <Spinner v-if="revalidating" />
                <RefreshCwIcon v-else />
                保存改动并重新校验{{ edits.size > 0 ? ` (${edits.size})` : '' }}
              </Button>
            </div>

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
              empty-description="切换上方的状态筛选，或返回上一步检查解析结果。"
              @update:page="changeRowPage"
              @update:page-size="changeRowPageSize"
            >
              <template #cell-rowNumber="{ row }">
                <span class="tabular-nums text-muted-foreground">{{ row.rowNumber }}</span>
              </template>

              <template #cell-studentNo="{ row }">
                <EditableCell
                  :model-value="cellValue(row, 'studentNo')"
                  :class="isEdited(row, 'studentNo') ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                  @update:model-value="setCellEdit(row, 'studentNo', $event)"
                />
              </template>

              <template #cell-realName="{ row }">
                <EditableCell
                  :model-value="cellValue(row, 'realName')"
                  :class="isEdited(row, 'realName') ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                  @update:model-value="setCellEdit(row, 'realName', $event)"
                />
              </template>

              <template #cell-departmentCode="{ row }">
                <EditableCell
                  :model-value="cellValue(row, 'departmentCode')"
                  :class="isEdited(row, 'departmentCode') ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                  @update:model-value="setCellEdit(row, 'departmentCode', $event)"
                />
              </template>

              <template #cell-majorCode="{ row }">
                <EditableCell
                  :model-value="cellValue(row, 'majorCode')"
                  :class="isEdited(row, 'majorCode') ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                  @update:model-value="setCellEdit(row, 'majorCode', $event)"
                />
              </template>

              <template #cell-classCode="{ row }">
                <EditableCell
                  :model-value="cellValue(row, 'classCode')"
                  :class="isEdited(row, 'classCode') ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                  @update:model-value="setCellEdit(row, 'classCode', $event)"
                />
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

            <div class="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" @click="currentStep = 2">
                <ArrowLeftIcon />
                上一步
              </Button>
              <Button @click="currentStep = 4">
                下一步：确认导入
                <ArrowRightIcon />
              </Button>
            </div>
          </section>

          <!-- 步骤 4：确认导入 -->
          <section v-else-if="currentStep === 4 && job" class="flex flex-col gap-4">
            <Alert>
              <CheckCircle2Icon />
              <AlertTitle>请确认导入结果</AlertTitle>
              <AlertDescription>
                确认后后端会按当前预览结果写入名单，操作不可撤销。
              </AlertDescription>
            </Alert>

            <div class="grid gap-3 sm:grid-cols-3">
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">将新增</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.validRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">将跳过（已存在）</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.existingRows }}</p>
              </div>
              <div class="rounded-lg border bg-muted/30 p-3">
                <p class="text-xs text-muted-foreground">错误</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.invalidRows }}</p>
              </div>
            </div>

            <dl class="grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-3">
              <dt class="text-muted-foreground">文件名</dt>
              <dd class="sm:col-span-2 break-all">{{ job.fileName }}</dd>
              <dt class="text-muted-foreground">解析时间</dt>
              <dd class="sm:col-span-2">{{ formatDateTime(job.previewedAt) }}</dd>
              <dt class="text-muted-foreground">任务 ID</dt>
              <dd class="font-mono text-xs sm:col-span-2">{{ job.id }}</dd>
            </dl>

            <Alert v-if="!canConfirm" variant="destructive">
              <TriangleAlertIcon />
              <AlertDescription>
                当前任务状态为「{{ STUDENT_IMPORT_STATUS_LABEL[job.status] }}」，无法确认导入。
              </AlertDescription>
            </Alert>

            <div class="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" @click="currentStep = 3">
                <ArrowLeftIcon />
                上一步
              </Button>
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  :disabled="cancelling || confirming"
                  @click="handleCancelJob"
                >
                  <Spinner v-if="cancelling" />
                  取消任务
                </Button>
                <Button :disabled="!canConfirm || confirming || cancelling" @click="handleConfirm">
                  <Spinner v-if="confirming" />
                  确认导入
                </Button>
              </div>
            </div>
          </section>

          <!-- 兜底：任务不存在时回到第一步 -->
          <section v-else class="flex flex-col gap-3">
            <p class="text-sm text-muted-foreground">请先上传名单文件。</p>
            <div>
              <Button variant="outline" @click="handleRestart">回到上传步骤</Button>
            </div>
          </section>
        </CardContent>
      </Card>

      <div class="flex justify-start">
        <Button variant="ghost" size="sm" @click="goToBatches">
          <ArrowLeftIcon />
          返回批次列表
        </Button>
      </div>
    </div>
  </BasicPage>
</template>
