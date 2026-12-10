/**
 * 名单导入通用常量与限制。
 *
 * 限制全部配置化：可通过环境变量覆盖，默认值满足第一版需求。
 */

export type RosterColumnKey =
  | 'studentNo'
  | 'realName'
  | 'departmentCode'
  | 'majorCode'
  | 'classCode'

/** 模板表头（第一行固定） */
export const ROSTER_TEMPLATE_HEADERS: readonly string[] = [
  '学号',
  '姓名',
  '学院编码',
  '专业编码',
  '班级编码',
]

/** 表头别名：中文模板列名与英文列名都接受 */
export const ROSTER_HEADER_ALIASES: Readonly<Record<string, RosterColumnKey>> = {
  学号: 'studentNo',
  studentNo: 'studentNo',
  student_no: 'studentNo',
  姓名: 'realName',
  realName: 'realName',
  real_name: 'realName',
  学院编码: 'departmentCode',
  departmentCode: 'departmentCode',
  department_code: 'departmentCode',
  专业编码: 'majorCode',
  majorCode: 'majorCode',
  major_code: 'majorCode',
  班级编码: 'classCode',
  classCode: 'classCode',
  class_code: 'classCode',
}

export interface RosterImportLimits {
  /** 单文件最大字节数；与 FilesModule 策略保持一致 */
  maxFileSizeBytes: number
  /** xlsx 最大工作表数量 */
  maxSheets: number
  /** 最大数据行数（不含表头） */
  maxRows: number
  /** 最大列数 */
  maxColumns: number
  /** 错误报告与预览单次返回上限 */
  maxPreviewRows: number
}

export const DEFAULT_ROSTER_IMPORT_LIMITS: RosterImportLimits = {
  maxFileSizeBytes: 5 * 1024 * 1024,
  maxSheets: 4,
  maxRows: 5000,
  maxColumns: 16,
  maxPreviewRows: 50,
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback

  const parsed = Number(value.trim())

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** 从环境变量读取名单导入限制；非法值回退默认值 */
export function loadRosterImportLimits(env: NodeJS.ProcessEnv = process.env): RosterImportLimits {
  return {
    maxFileSizeBytes: readPositiveInt(
      env['ROSTER_IMPORT_MAX_FILE_BYTES'],
      DEFAULT_ROSTER_IMPORT_LIMITS.maxFileSizeBytes,
    ),
    maxSheets: readPositiveInt(
      env['ROSTER_IMPORT_MAX_SHEETS'],
      DEFAULT_ROSTER_IMPORT_LIMITS.maxSheets,
    ),
    maxRows: readPositiveInt(env['ROSTER_IMPORT_MAX_ROWS'], DEFAULT_ROSTER_IMPORT_LIMITS.maxRows),
    maxColumns: readPositiveInt(
      env['ROSTER_IMPORT_MAX_COLUMNS'],
      DEFAULT_ROSTER_IMPORT_LIMITS.maxColumns,
    ),
    maxPreviewRows: readPositiveInt(
      env['ROSTER_IMPORT_MAX_PREVIEW_ROWS'],
      DEFAULT_ROSTER_IMPORT_LIMITS.maxPreviewRows,
    ),
  }
}

/** 导入错误码：稳定标识，供前端展示与错误报告使用 */
export const ROSTER_IMPORT_ERROR = {
  FILE_FORMAT_INVALID: 'FILE_FORMAT_INVALID',
  ENCODING_INVALID: 'ENCODING_INVALID',
  SHEET_COUNT_EXCEEDED: 'SHEET_COUNT_EXCEEDED',
  ROW_LIMIT_EXCEEDED: 'ROW_LIMIT_EXCEEDED',
  COLUMN_LIMIT_EXCEEDED: 'COLUMN_LIMIT_EXCEEDED',
  HEADER_MISMATCH: 'HEADER_MISMATCH',
  FORMULA_NOT_ALLOWED: 'FORMULA_NOT_ALLOWED',
  FIELD_REQUIRED: 'FIELD_REQUIRED',
  STUDENT_NO_INVALID: 'STUDENT_NO_INVALID',
  STUDENT_NO_NOT_TEXT: 'STUDENT_NO_NOT_TEXT',
  DUPLICATE_IN_FILE: 'DUPLICATE_IN_FILE',
  STUDENT_NOT_FOUND: 'STUDENT_NOT_FOUND',
  STUDENT_ACCOUNT_INACTIVE: 'STUDENT_ACCOUNT_INACTIVE',
  NAME_MISMATCH: 'NAME_MISMATCH',
  ORG_MISMATCH: 'ORG_MISMATCH',
  OUT_OF_SCOPE: 'OUT_OF_SCOPE',
  BATCH_CONFLICT: 'BATCH_CONFLICT',
  BATCH_NOT_IMPORTABLE: 'BATCH_NOT_IMPORTABLE',
  IMPORT_PREVIEW_STALE: 'IMPORT_PREVIEW_STALE',
  JOB_NOT_PREVIEWED: 'JOB_NOT_PREVIEWED',
  JOB_ALREADY_CONFIRMED: 'JOB_ALREADY_CONFIRMED',
} as const

export type RosterImportErrorCode = (typeof ROSTER_IMPORT_ERROR)[keyof typeof ROSTER_IMPORT_ERROR]

/** 仍有效的批次状态：学生已属于这些批次时判定为冲突 */
export const EFFECTIVE_BATCH_STATUSES = ['UPCOMING', 'ACTIVE'] as const

/** 允许导入的批次状态 */
export const IMPORTABLE_BATCH_STATUSES = ['DRAFT', 'UPCOMING', 'ACTIVE'] as const
