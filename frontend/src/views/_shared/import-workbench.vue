<script setup lang="ts">
/**
 * 统一页面级数据导入工作台（?view=import）
 *
 * 四步闭环：1. 上传文件 → 2. 解析校验 → 3. 数据预览 → 4. 确认导入。
 * 对齐 graduation-batches 的页面级向导体验，预留全宽表格与后续行内编辑 / AI 审核扩展空间。
 */
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/ui/stepper'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { StatusTone } from '@/constants/rbac-labels'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import * as importCenterApi from '@/services/api/import-center.api'
import type { ImportJobItem, ImportRowEdit, ImportRowItem } from '@/services/api/import-center.api'
import { useAuthStore } from '@/stores/auth'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
  HistoryIcon,
  RefreshCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
  XIcon,
} from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import { toast } from 'vue-sonner'

export type WorkbenchImportType = 'ORGANIZATION_UNIT' | 'PERSONNEL_ROSTER' | 'STUDENT_ROSTER'

interface PreviewColumn {
  key: string
  label: string
}

interface ImportTypePreset {
  pageTitle: string
  pageDescription: string
  backLabel: string
  templateFilename: string
  tips: readonly string[]
  columns: readonly PreviewColumn[]
}

const PRESETS: Record<WorkbenchImportType, ImportTypePreset> = {
  ORGANIZATION_UNIT: {
    pageTitle: '批量导入学校与院系',
    pageDescription:
      '支持通过 Excel 或 CSV 批量导入学校、院系、专业与班级，同文件内按层级自动挂载。',
    backLabel: '返回组织架构',
    templateFilename: 'organization-unit-template',
    tips: [
      '“组织类型”填写：学校 / 院系 / 专业 / 班级（支持对应英文枚举）。',
      '院系若留空“上级编码”，默认挂载到当前启用的学校根节点；专业须填院系编码，班级须填专业编码。',
      '同文件内可混合导入多级节点，系统按 SCHOOL → DEPARTMENT → MAJOR → CLASS 顺序自动创建，已存在编码会自动跳过。',
    ],
    columns: [
      { key: 'code', label: '组织编码' },
      { key: 'name', label: '组织名称' },
      { key: 'type', label: '组织类型' },
      { key: 'parentCode', label: '上级编码' },
      { key: 'gradeYear', label: '入学年份' },
      { key: 'sortOrder', label: '排序' },
    ],
  },
  PERSONNEL_ROSTER: {
    pageTitle: '批量导入教师与工作人员',
    pageDescription:
      '统一导入教师、辅导员与工作人员档案并自动创建登录账号；支持按岗位授予管理员角色与覆盖已存在档案。',
    backLabel: '返回教职工档案',
    templateFilename: 'personnel-roster-template',
    tips: [
      '“人员类型”必填：教师 / 辅导员 / 工作人员；仅“教师”会授予 TEACHER 角色并建立教师档案。',
      '“邮箱”必填，用于接收激活码；“任职状态”可选：在职 / 休假 / 离职（留空默认在职）。',
      '“岗位”填写学校管理员 / 院系管理员（学院管理员）/ 专业管理员时，导入即授予对应角色，组织编码须匹配对应类型。',
      '勾选「覆盖已存在」后，已存在工号会按表格更新档案，并以表为准增删教师/管理员角色。',
    ],
    columns: [
      { key: 'employeeNo', label: '工号' },
      { key: 'name', label: '姓名' },
      { key: 'email', label: '邮箱' },
      { key: 'kind', label: '人员类型' },
      { key: 'organizationCode', label: '组织编码' },
      { key: 'positionName', label: '岗位' },
      { key: 'teacherNo', label: '教师工号' },
      { key: 'title', label: '职称' },
      { key: 'employmentStatus', label: '任职状态' },
    ],
  },
  STUDENT_ROSTER: {
    pageTitle: '批量导入学生花名册',
    pageDescription:
      '批量建立学生档案并生成激活码，学校管理员可导入全部学院，学院管理员仅可导入本学院学生。',
    backLabel: '返回学生档案',
    templateFilename: 'student-roster-template',
    tips: [
      '邮箱必填：学生注册账号时必须使用与档案完全一致的邮箱。',
      '激活码留空时由系统自动生成，导入完成后可在学生档案页批量发送激活码邮件。',
      '班级编码可留空，学生支持先建档后分班；已存在学号会自动标记跳过。',
    ],
    columns: [
      { key: 'studentNo', label: '学号' },
      { key: 'name', label: '姓名' },
      { key: 'email', label: '邮箱' },
      { key: 'classCode', label: '班级编码' },
      { key: 'organizationCode', label: '学院编码' },
      { key: 'enrollmentYear', label: '入学年份' },
    ],
  },
}

const ROW_STATUS_LABEL: Record<ImportRowItem['status'], string> = {
  VALID: '可导入',
  EXISTING: '已存在',
  INVALID: '异常',
}

const ROW_STATUS_TONE: Record<ImportRowItem['status'], StatusTone> = {
  VALID: 'success',
  EXISTING: 'info',
  INVALID: 'danger',
}

const JOB_STATUS_LABEL: Record<string, string> = {
  PENDING: '待处理',
  VALIDATING: '校验中',
  PREVIEWED: '待确认',
  IMPORTING: '导入中',
  SUCCEEDED: '导入成功',
  FAILED: '导入失败',
  CANCELLED: '已取消',
}

const JOB_STATUS_TONE: Record<string, StatusTone> = {
  PENDING: 'info',
  VALIDATING: 'info',
  PREVIEWED: 'warning',
  IMPORTING: 'info',
  SUCCEEDED: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
}

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
const ACCEPTED_EXTENSIONS = ['.xlsx', '.csv']
const PAGE_SIZE = 20

type WizardStep = 1 | 2 | 3 | 4
type RowTab = 'ALL' | ImportRowItem['status']

const steps: Array<{ step: WizardStep; title: string }> = [
  { step: 1, title: '上传文件' },
  { step: 2, title: '解析校验' },
  { step: 3, title: '数据预览' },
  { step: 4, title: '确认导入' },
]

const props = defineProps<{
  type: WorkbenchImportType
  organizationUnitId?: string
}>()

const emit = defineEmits<{
  back: []
  completed: [result: { insertedRows: number; skippedRows: number }]
}>()

const preset = computed(() => PRESETS[props.type])

const currentStep = ref<WizardStep>(1)
const fileInputRef = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const dragActive = ref(false)
const overwriteExisting = ref(false)

const uploading = ref(false)
const uploadProgress = ref(0)
const confirming = ref(false)
const cancelling = ref(false)
const downloadingTemplate = ref<'xlsx' | 'csv' | null>(null)
const downloadingReport = ref(false)

const job = ref<ImportJobItem | null>(null)
const rows = ref<ImportRowItem[]>([])
const rowsTotal = ref(0)
const rowsPage = ref(1)
const rowsLoading = ref(false)
const revalidating = ref(false)
const activeRowTab = ref<RowTab>('ALL')
const confirmResult = ref<{
  insertedRows: number
  skippedRows: number
  updatedRows?: number
} | null>(null)
/** 覆盖模式下已存在行也会被确认写入，因此计入可确认行数 */
const confirmableRows = computed(() => {
  if (!job.value) return 0

  const overwriteEnabled = props.type === 'PERSONNEL_ROSTER' && overwriteExisting.value

  return job.value.validRows + (overwriteEnabled ? job.value.existingRows : 0)
})
/** 未提交的单元格改动：rowId -> { rowNumber, values } */
const edits = ref<Map<string, { rowNumber: number; values: Record<string, string> }>>(new Map())

// ——————————————————————————————————————————————
// 导入历史弹窗：list 列表视图 ↔ detail 详情视图
// ——————————————————————————————————————————————

const historyOpen = ref(false)
const dialogView = ref<'list' | 'detail'>('list')

const history = ref<ImportJobItem[]>([])
const historyLoading = ref(false)
const detailJob = ref<ImportJobItem | null>(null)
const detailRows = ref<ImportRowItem[]>([])
const invalidDetailRows = ref<ImportRowItem[]>([])
const detailLoading = ref(false)
const downloadingSource = ref(false)
const authStore = useAuthStore()
const deleteDialogOpen = ref(false)
const pendingDelete = ref<ImportJobItem | null>(null)
const deletingJobId = ref<string | null>(null)

/** 只有上传者本人可以删除，管理员查看他人记录时也不显示删除入口 */
const canDeleteJob = (item: ImportJobItem): boolean => item.createdById === authStore.user?.id

const invalidRows = computed(() => invalidDetailRows.value)
const detailStats = computed(() => {
  const detail = detailJob.value
  if (!detail) return []

  return [
    { label: '总行数', value: detail.totalRows },
    { label: '成功', value: detail.insertedRows },
    { label: '已存在', value: detail.existingRows },
    { label: '异常', value: detail.invalidRows },
  ]
})

async function loadHistory(): Promise<void> {
  historyLoading.value = true
  try {
    const result = await importCenterApi.listImportJobs(props.type, { page: 1, pageSize: 20 })
    history.value = result.list
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载导入历史失败')
  } finally {
    historyLoading.value = false
  }
}

function openHistory(): void {
  dialogView.value = 'list'
  historyOpen.value = true
  void loadHistory()
}

function backToList(): void {
  dialogView.value = 'list'
  detailJob.value = null
  detailRows.value = []
  invalidDetailRows.value = []
  detailLoading.value = false
}

async function openDetail(jobId: string): Promise<void> {
  dialogView.value = 'detail'
  detailJob.value = null
  detailRows.value = []
  invalidDetailRows.value = []
  detailLoading.value = true
  try {
    const [jobResult, rowsResult, invalidResult] = await Promise.all([
      importCenterApi.getImportJob(jobId),
      importCenterApi.listImportRows(jobId, { page: 1, pageSize: 20 }),
      importCenterApi.listImportInvalidRows(jobId),
    ])
    detailJob.value = jobResult
    detailRows.value = rowsResult.list
    // 异常行常常不在第一页预览里，必须按状态单独取全量才能正常呈现
    invalidDetailRows.value = invalidResult
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载导入记录详情失败')
    backToList()
  } finally {
    detailLoading.value = false
  }
}

let progressTimer: ReturnType<typeof setInterval> | undefined

function stopProgressTimer(): void {
  if (progressTimer !== undefined) {
    clearInterval(progressTimer)
    progressTimer = undefined
  }
}

onBeforeUnmount(stopProgressTimer)

const fileSizeWarning = computed(() =>
  selectedFile.value ? selectedFile.value.size > MAX_FILE_SIZE_BYTES : false,
)

const totalPages = computed(() => Math.max(1, Math.ceil(rowsTotal.value / PAGE_SIZE)))

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')

  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

async function handleDownloadTemplate(format: 'xlsx' | 'csv'): Promise<void> {
  if (downloadingTemplate.value) return

  downloadingTemplate.value = format

  try {
    const blob = await importCenterApi.downloadImportTemplate(props.type, format)

    triggerBlobDownload(blob, `${preset.value.templateFilename}.${format}`)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '模板下载失败')
  } finally {
    downloadingTemplate.value = null
  }
}

function isAcceptedFile(file: File): boolean {
  const name = file.name.toLowerCase()

  return ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))
}

function pickFile(file: File | null | undefined): void {
  if (!file) return

  if (!isAcceptedFile(file)) {
    toast.error('仅支持 .xlsx 或 .csv 格式的文件')
    return
  }

  selectedFile.value = file
}

function handleFileInputChange(event: Event): void {
  const input = event.target as HTMLInputElement

  pickFile(input.files?.[0])
}

function handleDrop(event: DragEvent): void {
  dragActive.value = false
  pickFile(event.dataTransfer?.files?.[0])
}

async function loadRows(targetPage = 1): Promise<void> {
  if (!job.value) return

  rowsLoading.value = true

  try {
    const result = await importCenterApi.listImportRows(job.value.id, {
      page: targetPage,
      pageSize: PAGE_SIZE,
      status: activeRowTab.value === 'ALL' ? undefined : activeRowTab.value,
    })

    rows.value = result.list
    rowsTotal.value = result.total
    rowsPage.value = result.page
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载预览明细失败')
  } finally {
    rowsLoading.value = false
  }
}

function cellValue(row: ImportRowItem, key: string): string {
  const value = edits.value.get(row.id)?.values[key]

  if (value !== undefined) return value

  const original = row.data[key]

  return original === null || original === undefined ? '' : String(original)
}

function isEdited(row: ImportRowItem, key: string): boolean {
  return edits.value.get(row.id)?.values[key] !== undefined
}

function setCellEdit(row: ImportRowItem, key: string, value: string): void {
  const existing = edits.value.get(row.id) ?? { rowNumber: row.rowNumber, values: {} }

  existing.values[key] = value
  edits.value.set(row.id, existing)
}

async function handleRevalidate(): Promise<void> {
  if (!job.value || revalidating.value || edits.value.size === 0) return

  revalidating.value = true

  const payload: ImportRowEdit[] = [...edits.value.values()].map((item) => ({
    rowNumber: item.rowNumber,
    values: item.values,
  }))

  try {
    const result = await importCenterApi.updateImportRows(
      job.value.id,
      job.value.version,
      payload,
      overwriteExisting.value,
    )

    job.value = result.job
    edits.value.clear()
    await loadRows(rowsPage.value)
    toast.success(`已保存 ${payload.length} 行改动并重新校验`)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存改动失败')
  } finally {
    revalidating.value = false
  }
}

async function handleStartPreview(): Promise<void> {
  if (!selectedFile.value || uploading.value) return

  uploading.value = true
  uploadProgress.value = 15
  currentStep.value = 2

  stopProgressTimer()
  progressTimer = setInterval(() => {
    if (uploadProgress.value < 88) {
      uploadProgress.value = Math.min(88, uploadProgress.value + 12)
    }
  }, 180)

  try {
    const res = await importCenterApi.previewImport({
      type: props.type,
      organizationUnitId: props.organizationUnitId,
      overwriteExisting: overwriteExisting.value,
      file: selectedFile.value,
    })

    stopProgressTimer()
    uploadProgress.value = 100
    job.value = res.job
    activeRowTab.value = 'ALL'
    currentStep.value = 3
    await loadRows(1)
  } catch (error) {
    stopProgressTimer()
    currentStep.value = 1
    toast.error(error instanceof Error ? error.message : '文件解析校验失败')
  } finally {
    uploading.value = false
  }
}

function handleTabChange(tab: string | number): void {
  activeRowTab.value = String(tab) as RowTab
  void loadRows(1)
}

function resetWizard(): void {
  stopProgressTimer()
  currentStep.value = 1
  selectedFile.value = null
  dragActive.value = false
  uploading.value = false
  uploadProgress.value = 0
  confirming.value = false
  job.value = null
  edits.value.clear()
  rows.value = []
  rowsTotal.value = 0
  rowsPage.value = 1
  activeRowTab.value = 'ALL'
  confirmResult.value = null
  overwriteExisting.value = false
  if (fileInputRef.value) fileInputRef.value.value = ''
}

async function handleCancelAndReset(): Promise<void> {
  if (cancelling.value) return

  if (job.value && job.value.status === 'PREVIEWED') {
    cancelling.value = true
    await importCenterApi.cancelImport(job.value.id).catch(() => undefined)
    cancelling.value = false
  }

  resetWizard()
}

async function handleDownloadErrorReport(): Promise<void> {
  if (!job.value || downloadingReport.value) return

  downloadingReport.value = true

  try {
    const blob = await importCenterApi.downloadImportErrorReport(job.value.id)

    triggerBlobDownload(blob, `import-errors-${job.value.id}.xlsx`)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '错误报告下载失败')
  } finally {
    downloadingReport.value = false
  }
}

function askDeleteJob(item: ImportJobItem): void {
  if (!canDeleteJob(item)) return
  pendingDelete.value = item
  deleteDialogOpen.value = true
}

async function handleDeleteJob(): Promise<void> {
  const target = pendingDelete.value
  if (!target || deletingJobId.value !== null) return

  deletingJobId.value = target.id

  try {
    await importCenterApi.deleteImportJob(target.id)
    toast.success('导入记录及源文件已删除')
    if (detailJob.value?.id === target.id) backToList()
    await loadHistory()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除导入记录失败')
  } finally {
    deleteDialogOpen.value = false
    pendingDelete.value = null
    deletingJobId.value = null
  }
}

/** 取回该次导入上传的原始文件，按文件记录里的 provider 读取真实存储位置 */
async function handleDownloadSource(): Promise<void> {
  if (!detailJob.value || downloadingSource.value) return

  downloadingSource.value = true

  try {
    const blob = await importCenterApi.downloadImportSource(detailJob.value.id)
    triggerBlobDownload(blob, detailJob.value.fileName)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '下载原始文件失败')
  } finally {
    downloadingSource.value = false
  }
}

async function handleConfirm(): Promise<void> {
  if (!job.value || confirming.value || confirmableRows.value === 0) return
  if (edits.value.size > 0) {
    toast.error('请先保存改动并重新校验，再确认导入')
    return
  }

  confirming.value = true

  try {
    const res = await importCenterApi.confirmImport(job.value.id, overwriteExisting.value)

    job.value = res.job
    confirmResult.value = {
      insertedRows: res.insertedRows,
      skippedRows: res.skippedRows,
      updatedRows: res.updatedRows,
    }
    currentStep.value = 4
    toast.success(`导入完成：成功写入 ${res.insertedRows} 条`)
    emit('completed', confirmResult.value)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '确认导入失败')
  } finally {
    confirming.value = false
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`

  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
</script>

<template>
  <BasicPage :title="preset.pageTitle" :description="preset.pageDescription">
    <template #actions>
      <Button variant="outline" @click="openHistory">
        <HistoryIcon />
        导入历史
      </Button>
      <Button variant="outline" @click="emit('back')">
        <ArrowLeftIcon />
        {{ preset.backLabel }}
      </Button>
    </template>

    <div v-auto-animate="{ duration: 220, easing: 'ease-in-out' }" class="flex flex-col gap-6">
      <!-- 步骤条 -->
      <Card>
        <CardContent class="py-5">
          <Stepper :model-value="currentStep" class="w-full">
            <StepperItem
              v-for="(item, idx) in steps"
              :key="item.step"
              :step="item.step"
              class="relative flex w-full flex-col items-center justify-center"
            >
              <StepperTrigger disabled class="flex flex-col items-center gap-1.5">
                <StepperIndicator>{{ item.step }}</StepperIndicator>
                <StepperTitle class="text-xs font-medium sm:text-sm">{{ item.title }}</StepperTitle>
              </StepperTrigger>
              <StepperSeparator
                v-if="idx < steps.length - 1"
                class="absolute top-4 right-[calc(-50%+18px)] left-[calc(50%+18px)]"
              />
            </StepperItem>
          </Stepper>
        </CardContent>
      </Card>

      <!-- Step 1: 上传文件 -->
      <Card v-if="currentStep === 1">
        <CardHeader>
          <CardTitle>上传导入文件</CardTitle>
          <CardDescription>请先下载标准模板并按规范填写，确认无误后上传校验。</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-5">
          <div
            class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-4"
          >
            <div>
              <p class="text-sm font-medium">标准导入模板</p>
              <p class="text-xs text-muted-foreground">
                请保留第一行表头名称，建议优先使用 Excel 模板（含填写说明页）。
              </p>
            </div>
            <div class="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                :disabled="downloadingTemplate !== null"
                @click="handleDownloadTemplate('xlsx')"
              >
                <Spinner v-if="downloadingTemplate === 'xlsx'" class="size-3.5" />
                <DownloadIcon v-else class="size-3.5" />
                Excel 模板 (.xlsx)
              </Button>
              <Button
                variant="outline"
                size="sm"
                :disabled="downloadingTemplate !== null"
                @click="handleDownloadTemplate('csv')"
              >
                <Spinner v-if="downloadingTemplate === 'csv'" class="size-3.5" />
                <DownloadIcon v-else class="size-3.5" />
                CSV 模板 (.csv)
              </Button>
            </div>
          </div>

          <Alert>
            <TriangleAlertIcon class="size-4" />
            <AlertTitle class="text-sm">填写规范与校验规则</AlertTitle>
            <AlertDescription>
              <ul class="mt-1.5 list-disc space-y-1 pl-4 text-xs">
                <li v-for="(tip, idx) in preset.tips" :key="idx">{{ tip }}</li>
              </ul>
            </AlertDescription>
          </Alert>

          <label
            v-if="props.type === 'PERSONNEL_ROSTER'"
            class="flex cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-4 py-3 text-sm"
          >
            <Checkbox
              :model-value="overwriteExisting"
              aria-label="覆盖已存在"
              @update:model-value="overwriteExisting = $event === true"
            />
            <span class="flex flex-col">
              <span class="font-medium">覆盖已存在</span>
              <span class="text-xs text-muted-foreground">
                勾选后按表格更新已存在工号的档案，并以表为准增删教师/管理员角色；不勾选则跳过建号、仅补授缺失角色
              </span>
            </span>
          </label>

          <div
            class="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-10 text-center transition-colors"
            :class="
              dragActive
                ? 'border-primary bg-primary/5'
                : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30'
            "
            @click="fileInputRef?.click()"
            @dragover.prevent="dragActive = true"
            @dragleave.prevent="dragActive = false"
            @drop.prevent="handleDrop"
          >
            <input
              ref="fileInputRef"
              type="file"
              accept=".xlsx,.csv"
              class="hidden"
              @change="handleFileInputChange"
            />
            <div class="flex size-12 items-center justify-center rounded-full bg-muted">
              <UploadIcon class="size-6 text-muted-foreground" />
            </div>
            <div>
              <p class="text-sm font-medium">点击选择或拖拽文件到此处上传</p>
              <p class="mt-1 text-xs text-muted-foreground">
                支持 .xlsx、.csv 格式，单文件不超过 5 MB
              </p>
            </div>
          </div>

          <div
            v-if="selectedFile"
            class="flex items-center justify-between rounded-lg border bg-card p-3.5 text-sm"
          >
            <div class="flex items-center gap-3 overflow-hidden">
              <FileSpreadsheetIcon class="size-5 shrink-0 text-emerald-600" />
              <div class="min-w-0">
                <p class="truncate font-medium">{{ selectedFile.name }}</p>
                <p class="text-xs text-muted-foreground">{{ formatFileSize(selectedFile.size) }}</p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="移除文件"
              @click="
                () => {
                  selectedFile = null
                  if (fileInputRef) fileInputRef.value = ''
                }
              "
            >
              <XIcon class="size-4" />
            </Button>
          </div>

          <Alert v-if="fileSizeWarning" variant="destructive">
            <TriangleAlertIcon class="size-4" />
            <AlertDescription class="text-xs">
              文件体积超过 5 MB 限制，上传后可能会被服务端拒绝。
            </AlertDescription>
          </Alert>

          <Separator />

          <div class="flex items-center justify-end gap-3">
            <Button variant="outline" @click="emit('back')">取消</Button>
            <Button :disabled="!selectedFile || uploading" @click="handleStartPreview">
              下一步：解析校验
              <ArrowRightIcon class="size-4" />
            </Button>
          </div>
        </CardContent>
      </Card>

      <!-- Step 2: 解析校验中 -->
      <Card v-else-if="currentStep === 2">
        <CardContent class="flex flex-col items-center justify-center gap-4 py-14">
          <Spinner class="size-8 text-primary" />
          <div class="text-center">
            <p class="text-base font-medium">正在解析并校验数据...</p>
            <p class="mt-1 text-xs text-muted-foreground">
              系统正在逐行核对字段格式、关联编码与重复记录，不会写入正式业务表。
            </p>
          </div>
          <Progress :model-value="uploadProgress" class="w-full max-w-md" />
        </CardContent>
      </Card>

      <!-- Step 3: 全宽数据预览 -->
      <template v-else-if="currentStep === 3 && job">
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card>
            <CardContent class="pt-5">
              <p class="text-xs text-muted-foreground">总数据行</p>
              <p class="mt-1 text-2xl font-semibold tabular-nums">{{ job.totalRows }}</p>
            </CardContent>
          </Card>
          <Card class="border-emerald-500/20 bg-emerald-500/5">
            <CardContent class="pt-5">
              <p class="text-xs text-emerald-700 dark:text-emerald-400">可导入</p>
              <p
                class="mt-1 text-2xl font-semibold text-emerald-700 tabular-nums dark:text-emerald-400"
              >
                {{ job.validRows }}
              </p>
            </CardContent>
          </Card>
          <Card class="border-sky-500/20 bg-sky-500/5">
            <CardContent class="pt-5">
              <p class="text-xs text-sky-700 dark:text-sky-400">
                {{
                  props.type === 'PERSONNEL_ROSTER' && overwriteExisting
                    ? '已存在（覆盖更新）'
                    : '已存在（跳过）'
                }}
              </p>
              <p class="mt-1 text-2xl font-semibold text-sky-700 tabular-nums dark:text-sky-400">
                {{ job.existingRows }}
              </p>
            </CardContent>
          </Card>
          <Card class="border-destructive/20 bg-destructive/5">
            <CardContent class="pt-5">
              <p class="text-xs text-destructive">异常行</p>
              <p class="mt-1 text-2xl font-semibold text-destructive tabular-nums">
                {{ job.invalidRows }}
              </p>
            </CardContent>
          </Card>
        </div>

        <Alert v-if="job.status === 'FAILED' && job.errorMessage" variant="destructive">
          <TriangleAlertIcon class="size-4" />
          <AlertTitle class="text-sm">文件解析失败</AlertTitle>
          <AlertDescription class="text-xs">{{ job.errorMessage }}</AlertDescription>
        </Alert>

        <Card>
          <CardHeader class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>数据预览与校验明细</CardTitle>
              <CardDescription
                >文件：{{ job.fileName }}，仅“可导入”行会在确认后写入系统。</CardDescription
              >
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                v-if="job.invalidRows > 0"
                variant="outline"
                size="sm"
                :disabled="downloadingReport"
                @click="handleDownloadErrorReport"
              >
                <Spinner v-if="downloadingReport" class="size-3.5" />
                <DownloadIcon v-else class="size-3.5" />
                下载错误报告 (.csv)
              </Button>
              <Button
                variant="outline"
                size="sm"
                :disabled="revalidating || edits.size === 0"
                @click="handleRevalidate"
              >
                <Spinner v-if="revalidating" class="size-3.5" />
                <RefreshCwIcon v-else class="size-3.5" />
                保存改动并重新校验{{ edits.size > 0 ? ` (${edits.size})` : '' }}
              </Button>
              <RefreshButton
                label="刷新预览"
                size="sm"
                :loading="rowsLoading"
                @click="loadRows(rowsPage)"
              />
            </div>
          </CardHeader>

          <CardContent class="flex flex-col gap-4">
            <Tabs :model-value="activeRowTab" @update:model-value="handleTabChange">
              <TabsList>
                <TabsTrigger value="ALL">全部 ({{ job.totalRows }})</TabsTrigger>
                <TabsTrigger value="VALID">可导入 ({{ job.validRows }})</TabsTrigger>
                <TabsTrigger value="EXISTING">已存在 ({{ job.existingRows }})</TabsTrigger>
                <TabsTrigger value="INVALID">异常 ({{ job.invalidRows }})</TabsTrigger>
              </TabsList>
            </Tabs>

            <div class="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead class="w-16">行号</TableHead>
                    <TableHead class="w-24">状态</TableHead>
                    <TableHead v-for="col in preset.columns" :key="col.key">
                      {{ col.label }}
                    </TableHead>
                    <TableHead>校验说明</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-if="rowsLoading">
                    <TableCell
                      :colspan="preset.columns.length + 3"
                      class="h-28 text-center text-muted-foreground"
                    >
                      正在加载预览数据...
                    </TableCell>
                  </TableRow>
                  <TableRow v-else-if="rows.length === 0">
                    <TableCell
                      :colspan="preset.columns.length + 3"
                      class="h-28 text-center text-muted-foreground"
                    >
                      当前筛选条件下没有数据
                    </TableCell>
                  </TableRow>
                  <TableRow v-for="row in rows" v-else :key="row.id">
                    <TableCell class="font-mono text-xs text-muted-foreground">
                      {{ row.rowNumber }}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        :label="ROW_STATUS_LABEL[row.status]"
                        :tone="ROW_STATUS_TONE[row.status]"
                        size="sm"
                      />
                    </TableCell>
                    <TableCell
                      v-for="col in preset.columns"
                      :key="col.key"
                      class="max-w-[180px] p-1 text-sm"
                      :class="isEdited(row, col.key) ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                    >
                      <EditableCell
                        :model-value="cellValue(row, col.key)"
                        :placeholder="orPlaceholder(null)"
                        @update:model-value="setCellEdit(row, col.key, $event)"
                      />
                    </TableCell>
                    <TableCell class="max-w-[280px] text-xs">
                      <span
                        v-if="row.errorMessage"
                        :class="
                          row.status === 'INVALID' ? 'text-destructive' : 'text-muted-foreground'
                        "
                      >
                        {{ row.errorMessage }}
                      </span>
                      <span v-else class="text-muted-foreground">{{ orPlaceholder(null) }}</span>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>

            <div
              v-if="rowsTotal > PAGE_SIZE"
              class="flex items-center justify-between text-xs text-muted-foreground"
            >
              <span>共 {{ rowsTotal }} 条，第 {{ rowsPage }} / {{ totalPages }} 页</span>
              <div class="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  :disabled="rowsPage <= 1 || rowsLoading"
                  @click="loadRows(rowsPage - 1)"
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  :disabled="rowsPage >= totalPages || rowsLoading"
                  @click="loadRows(rowsPage + 1)"
                >
                  下一页
                </Button>
              </div>
            </div>

            <Separator />

            <p
              v-if="
                props.type === 'PERSONNEL_ROSTER' &&
                !overwriteExisting &&
                job.validRows === 0 &&
                job.existingRows > 0
              "
              class="text-xs text-amber-600"
            >
              全部为已存在工号；请点击「重新上传」并在第一步勾选「覆盖已存在」，即可按表格更新档案与角色。
            </p>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <Button
                variant="outline"
                :disabled="confirming || cancelling"
                @click="handleCancelAndReset"
              >
                重新上传
              </Button>
              <Button
                :disabled="confirming || job.status !== 'PREVIEWED' || confirmableRows === 0"
                @click="handleConfirm"
              >
                <Spinner v-if="confirming" class="size-4" />
                {{ confirming ? '正在写入...' : `确认导入 (${confirmableRows} 条)` }}
              </Button>
            </div>
          </CardContent>
        </Card>
      </template>

      <!-- Step 4: 确认导入结果 -->
      <Card v-else-if="currentStep === 4 && confirmResult">
        <CardContent class="flex flex-col items-center justify-center gap-4 py-14 text-center">
          <div
            class="flex size-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600"
          >
            <CheckCircle2Icon class="size-8" />
          </div>
          <div>
            <h3 class="text-xl font-semibold">导入完成</h3>
            <p class="mt-1.5 text-sm text-muted-foreground">
              新增
              <strong class="text-foreground">{{ confirmResult.insertedRows }}</strong> 条记录，
              <template v-if="(confirmResult.updatedRows ?? 0) > 0">
                覆盖更新
                <strong class="text-foreground">{{ confirmResult.updatedRows }}</strong> 条记录，
              </template>
              跳过 <strong class="text-foreground">{{ confirmResult.skippedRows }}</strong> 条记录。
            </p>
          </div>
          <div class="mt-2 flex flex-wrap items-center justify-center gap-3">
            <Button variant="outline" @click="resetWizard">继续导入</Button>
            <slot name="result-actions" />
            <Button @click="emit('back')">{{ preset.backLabel }}</Button>
          </div>
        </CardContent>
      </Card>
    </div>

    <Dialog v-model:open="historyOpen">
      <DialogContent class="sm:max-w-3xl">
        <DialogHeader class="pr-8">
          <DialogTitle class="flex items-center gap-1.5">
            <Button
              v-if="dialogView === 'detail'"
              variant="ghost"
              size="icon"
              aria-label="返回历史列表"
              @click="backToList"
            >
              <ArrowLeftIcon />
            </Button>
            {{ dialogView === 'detail' ? '导入记录详情' : '导入历史' }}
            <StatusBadge
              v-if="dialogView === 'detail' && detailJob"
              :label="JOB_STATUS_LABEL[detailJob.status] ?? detailJob.status"
              :tone="JOB_STATUS_TONE[detailJob.status] ?? 'neutral'"
              size="sm"
            />
          </DialogTitle>
          <DialogDescription v-if="dialogView === 'detail'" class="break-all">
            {{
              detailJob
                ? `${detailJob.fileName} · ${formatDateTime(detailJob.createdAt)}`
                : '正在加载导入记录...'
            }}
          </DialogDescription>
          <DialogDescription v-else>
            记录本业务模块历次批量导入的任务状态、成功/异常行数与错误明细；原始文件已按本地磁盘或七牛云存储保存，可下载取回。点击任意一行查看详情。
          </DialogDescription>
        </DialogHeader>

        <!-- 列表工具栏：与右上角关闭按钮分离，避免两个图标按钮挤在一起 -->
        <div v-if="dialogView === 'list'" class="flex items-center justify-between gap-4">
          <p class="text-xs text-muted-foreground">共 {{ history.length }} 条记录</p>
          <RefreshButton
            label="刷新记录"
            size="sm"
            :loading="historyLoading"
            @click="loadHistory"
          />
        </div>

        <!-- 列表视图 -->
        <div v-if="dialogView === 'list'" class="max-h-[60vh] overflow-y-auto">
          <div v-if="historyLoading" class="flex flex-col gap-2" aria-label="加载导入记录中">
            <Skeleton v-for="n in 5" :key="n" class="h-10 w-full" />
          </div>
          <Empty v-else-if="history.length === 0" class="border border-dashed py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileSpreadsheetIcon />
              </EmptyMedia>
              <EmptyTitle class="text-sm">暂无导入记录</EmptyTitle>
              <EmptyDescription class="text-xs">
                上传文件完成首次导入后，记录会显示在这里。
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
          <Table v-else>
            <TableHeader>
              <TableRow>
                <TableHead>文件</TableHead>
                <TableHead>状态</TableHead>
                <TableHead class="text-right">总行数</TableHead>
                <TableHead class="text-right">成功 / 异常</TableHead>
                <TableHead class="text-right">导入时间</TableHead>
                <TableHead class="w-14 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow
                v-for="item in history"
                :key="item.id"
                class="cursor-pointer"
                @click="openDetail(item.id)"
              >
                <TableCell>
                  <div class="flex min-w-0 items-center gap-2">
                    <FileSpreadsheetIcon class="size-4 shrink-0 text-muted-foreground" />
                    <span class="max-w-48 truncate text-sm font-medium" :title="item.fileName">
                      {{ item.fileName }}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge
                    :label="JOB_STATUS_LABEL[item.status] ?? item.status"
                    :tone="JOB_STATUS_TONE[item.status] ?? 'neutral'"
                    size="sm"
                  />
                </TableCell>
                <TableCell class="text-right tabular-nums">{{ item.totalRows }}</TableCell>
                <TableCell class="text-right tabular-nums">
                  <span class="text-foreground">{{ item.insertedRows }}</span>
                  <span class="text-muted-foreground"> / {{ item.invalidRows }}</span>
                </TableCell>
                <TableCell class="text-right text-muted-foreground">
                  {{ formatDateTime(item.createdAt) }}
                </TableCell>
                <TableCell class="text-right" @click.stop>
                  <Button
                    v-if="canDeleteJob(item)"
                    variant="ghost"
                    size="icon-sm"
                    :disabled="deletingJobId !== null"
                    :aria-label="`删除导入记录 ${item.fileName}`"
                    title="删除记录及源文件"
                    @click="askDeleteJob(item)"
                  >
                    <Trash2Icon class="size-4 text-muted-foreground hover:text-destructive" />
                  </Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>

        <!-- 详情视图 -->
        <div v-else class="max-h-[60vh] overflow-y-auto">
          <div v-if="detailLoading" class="flex flex-col gap-3">
            <Skeleton class="h-20 w-full" />
            <Skeleton class="h-32 w-full" />
          </div>
          <div v-else-if="detailJob" class="flex flex-col gap-5">
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div
                v-for="stat in detailStats"
                :key="stat.label"
                class="rounded-lg border bg-muted/30 p-3"
              >
                <p class="text-xs text-muted-foreground">{{ stat.label }}</p>
                <p class="mt-1 text-2xl font-semibold tabular-nums">{{ stat.value }}</p>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
              <div class="min-w-0">
                <p class="truncate text-sm font-medium">{{ detailJob.fileName }}</p>
                <p class="text-[11px] text-muted-foreground">
                  <template v-if="detailJob.fileId">
                    存储位置：{{ detailJob.provider === 'QINIU_S3' ? '七牛云存储' : '本地磁盘' }}
                    · 上传的原始文件可随时取回
                  </template>
                  <template v-else>原始文件已被移除，仅保留导入记录</template>
                </p>
              </div>
              <Button
                v-if="detailJob.fileId"
                variant="outline"
                size="sm"
                :disabled="downloadingSource"
                @click="handleDownloadSource"
              >
                <Spinner v-if="downloadingSource" class="size-3.5" />
                <DownloadIcon v-else class="size-3.5" />
                下载原始文件
              </Button>
            </div>

            <Alert v-if="detailJob.errorMessage" variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>任务错误</AlertTitle>
              <AlertDescription>{{ detailJob.errorMessage }}</AlertDescription>
            </Alert>

            <div class="flex flex-col gap-2">
              <p class="text-sm font-medium">异常明细</p>
              <Empty v-if="invalidRows.length === 0" class="border border-dashed py-6">
                <EmptyHeader>
                  <EmptyTitle class="text-sm">没有异常行</EmptyTitle>
                  <EmptyDescription class="text-xs"
                    >该次导入未发现校验失败的记录。</EmptyDescription
                  >
                </EmptyHeader>
              </Empty>
              <ul
                v-else
                v-auto-animate="{ duration: 180, easing: 'ease-out' }"
                class="flex flex-col gap-2"
              >
                <li
                  v-for="row in invalidRows"
                  :key="row.id"
                  class="rounded-md border p-2.5 text-xs"
                >
                  <div class="flex items-center gap-2">
                    <span class="text-[11px] text-muted-foreground">第 {{ row.rowNumber }} 行</span>
                    <StatusBadge
                      :label="ROW_STATUS_LABEL[row.status]"
                      :tone="ROW_STATUS_TONE[row.status]"
                      size="sm"
                    />
                  </div>
                  <p class="mt-1 text-sm">{{ row.errorMessage || '校验失败' }}</p>
                </li>
              </ul>
              <p v-if="detailRows.length > 0" class="text-[11px] text-muted-foreground">
                预览表仅展示前 {{ detailRows.length }} 行；上方异常明细已列出全部
                {{ invalidRows.length }} 条异常行。
              </p>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      v-model:open="deleteDialogOpen"
      destructive
      :is-loading="deletingJobId !== null"
      cancel-button-text="取消"
      confirm-button-text="删除记录及源文件"
      @confirm="handleDeleteJob"
    >
      <template #title>删除导入记录</template>
      <template #description>
        <p>
          删除「{{
            pendingDelete?.fileName
          }}」的导入记录及全部预览行；其源文件也会从当前存储位置（本地磁盘或七牛云）一并移除。此操作不可恢复。
        </p>
      </template>
    </ConfirmDialog>
  </BasicPage>
</template>
