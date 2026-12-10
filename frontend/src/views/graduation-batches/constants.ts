import type { StatusTone } from '@/constants/rbac-labels'
import type {
  BatchStudentStatus,
  GraduationBatchStatus,
  StudentImportRowStatus,
  StudentImportStatus,
  StudentImportStorageProvider,
} from '@/services/types/graduation-batch.type'

/**
 * 毕业批次相关枚举的展示文案与色调
 *
 * 与 rbac-labels 保持同一套约定：界面文案集中维护，
 * 避免每个页面各写一份 switch，也方便后续接入 i18n。
 */

// ——————————————————————————————————————————————
// 批次状态
// ——————————————————————————————————————————————

export const GRADUATION_BATCH_STATUS_LABEL: Record<GraduationBatchStatus, string> = {
  DRAFT: '草稿',
  UPCOMING: '待开始',
  ACTIVE: '进行中',
  COMPLETED: '已完成',
  ARCHIVED: '已归档',
}

export const GRADUATION_BATCH_STATUS_TONE: Record<GraduationBatchStatus, StatusTone> = {
  DRAFT: 'neutral',
  UPCOMING: 'warning',
  ACTIVE: 'success',
  COMPLETED: 'info',
  ARCHIVED: 'neutral',
}

export const GRADUATION_BATCH_STATUS_OPTIONS = (
  ['DRAFT', 'UPCOMING', 'ACTIVE', 'COMPLETED', 'ARCHIVED'] as const
).map((value) => ({ value, label: GRADUATION_BATCH_STATUS_LABEL[value] }))

/** 只允许沿固定顺序前进一步；ARCHIVED 之后没有下一步 */
export const NEXT_GRADUATION_BATCH_STATUS: Partial<
  Record<GraduationBatchStatus, GraduationBatchStatus>
> = {
  DRAFT: 'UPCOMING',
  UPCOMING: 'ACTIVE',
  ACTIVE: 'COMPLETED',
  COMPLETED: 'ARCHIVED',
}

// ——————————————————————————————————————————————
// 批次学生状态
// ——————————————————————————————————————————————

export const BATCH_STUDENT_STATUS_LABEL: Record<BatchStudentStatus, string> = {
  ACTIVE: '在册',
  WITHDRAWN: '已退出',
  COMPLETED: '已完成',
}

export const BATCH_STUDENT_STATUS_TONE: Record<BatchStudentStatus, StatusTone> = {
  ACTIVE: 'success',
  WITHDRAWN: 'danger',
  COMPLETED: 'info',
}

// ——————————————————————————————————————————————
// 导入任务状态
// ——————————————————————————————————————————————

export const STUDENT_IMPORT_STATUS_LABEL: Record<StudentImportStatus, string> = {
  PENDING: '待处理',
  VALIDATING: '解析校验中',
  PREVIEWED: '待确认',
  IMPORTING: '导入中',
  SUCCEEDED: '导入成功',
  FAILED: '导入失败',
  CANCELLED: '已取消',
}

export const STUDENT_IMPORT_STATUS_TONE: Record<StudentImportStatus, StatusTone> = {
  PENDING: 'neutral',
  VALIDATING: 'info',
  PREVIEWED: 'warning',
  IMPORTING: 'info',
  SUCCEEDED: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
}

// ——————————————————————————————————————————————
// 导入行状态
// ——————————————————————————————————————————————

export const STUDENT_IMPORT_ROW_STATUS_LABEL: Record<StudentImportRowStatus, string> = {
  VALID: '有效',
  EXISTING: '已存在',
  INVALID: '异常',
}

export const STUDENT_IMPORT_ROW_STATUS_TONE: Record<StudentImportRowStatus, StatusTone> = {
  VALID: 'success',
  EXISTING: 'info',
  INVALID: 'danger',
}

export const STUDENT_IMPORT_ROW_STATUS_OPTIONS = (['VALID', 'EXISTING', 'INVALID'] as const).map(
  (value) => ({ value, label: STUDENT_IMPORT_ROW_STATUS_LABEL[value] }),
)

// ——————————————————————————————————————————————
// 存储与文件
// ——————————————————————————————————————————————

export const STORAGE_PROVIDER_LABEL: Record<StudentImportStorageProvider, string> = {
  LOCAL: '本地存储',
  QINIU_S3: '七牛 S3',
}

const FILE_SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/**
 * 格式化文件大小
 *
 * 后端把 BigInt 序列化成十进制字符串，这里先安全转成数字再换算；
 * 非法值统一回退到破折号，避免页面上出现 `NaN undefined`。
 */
export function formatFileSize(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'

  const bytes = typeof value === 'number' ? value : Number(value)

  if (!Number.isFinite(bytes) || bytes < 0) return '—'

  let size = bytes
  let unitIndex = 0

  while (size >= 1024 && unitIndex < FILE_SIZE_UNITS.length - 1) {
    size /= 1024
    unitIndex += 1
  }

  const text = unitIndex === 0 ? String(Math.round(size)) : size.toFixed(size >= 100 ? 0 : 1)

  return `${text} ${FILE_SIZE_UNITS[unitIndex]}`
}
