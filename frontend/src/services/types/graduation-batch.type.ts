import type { PaginationQuery } from '@graduation/shared'

/**
 * 毕业批次 / 批次学生名单 / 学生名单导入 的前端类型
 *
 * 严格对应后端已冻结的接口契约，只描述真实返回的字段，
 * 不在这里做任何「前端推测字段」的补充。
 */

// ——————————————————————————————————————————————
// 毕业批次
// ——————————————————————————————————————————————

export type GraduationBatchStatus = 'DRAFT' | 'UPCOMING' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'

/** GET /graduation-batches 列表项 */
export interface GraduationBatchItem {
  id: string
  code: string
  name: string
  academicYear: number
  status: GraduationBatchStatus
  startAt: string | null
  endAt: string | null
  studentCount: number
  createdAt: string
}

/** GET /graduation-batches/:id 详情 */
export interface GraduationBatchDetail extends GraduationBatchItem {
  /** 后端判定是否可导入（仅 DRAFT / UPCOMING / ACTIVE） */
  importable: boolean
  activeStudentCount: number
}

export interface GraduationBatchListQuery extends PaginationQuery {
  status?: GraduationBatchStatus
  keyword?: string
}

export interface CreateGraduationBatchInput {
  code: string
  name: string
  academicYear: number
  startAt?: string | null
  endAt?: string | null
}

// ——————————————————————————————————————————————
// 批次学生名单
// ——————————————————————————————————————————————

export type BatchStudentStatus = 'ACTIVE' | 'WITHDRAWN' | 'COMPLETED'

/** GET /graduation-batches/:id/students 列表项 */
export interface BatchStudentItem {
  id: string
  studentProfileId: string
  studentNo: string
  realName: string
  classId: string | null
  className: string | null
  classCode: string | null
  majorName: string | null
  departmentName: string | null
  status: BatchStudentStatus
  joinedAt: string
}

export interface BatchStudentListQuery extends PaginationQuery {
  keyword?: string
  studentNo?: string
  realName?: string
  departmentId?: string
  majorId?: string
  classId?: string
}

// ——————————————————————————————————————————————
// 学生名单导入
// ——————————————————————————————————————————————

export type StudentImportStatus =
  | 'PENDING'
  | 'VALIDATING'
  | 'PREVIEWED'
  | 'IMPORTING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'

export type StudentImportRowStatus = 'VALID' | 'EXISTING' | 'INVALID'

export type StudentImportTemplateFormat = 'xlsx' | 'csv'

export type StudentImportStorageProvider = 'LOCAL' | 'QINIU_S3'

/** GET /graduation-batches/:id/student-imports 列表项 */
export interface StudentImportJobItem {
  id: string
  batchId: string | null
  status: StudentImportStatus
  version: number
  fileName: string
  /** 后端 BigInt 序列化后的十进制字符串 */
  fileSizeBytes: string
  fileSha256: string | null
  provider: StudentImportStorageProvider
  totalRows: number
  validRows: number
  existingRows: number
  invalidRows: number
  insertedRows: number
  skippedRows: number
  createdAt: string
  completedAt: string | null
}

/** 解析阶段产生的整表级错误 */
export interface StudentImportParseError {
  code: string
  message: string
  rowNumber: number | null
}

/** GET /student-batch-imports/:jobId 详情 */
export interface StudentImportJobDetail extends StudentImportJobItem {
  fileId: string | null
  createdById: string
  previewedAt: string | null
  confirmedAt: string | null
  errorMessage: string | null
  sheetNames: string[]
  parseErrors: StudentImportParseError[]
}

/** GET /student-batch-imports/:jobId/rows 列表项 */
export interface StudentImportRowItem {
  id: string
  rowNumber: number
  sheetName: string | null
  studentNo: string
  realName: string | null
  departmentCode: string | null
  majorCode: string | null
  classCode: string | null
  status: StudentImportRowStatus
  errorCode: string | null
  errorMessage: string | null
  studentProfileId: string | null
}

/** POST /graduation-batches/:id/student-imports/preview 响应 */
export interface StudentImportPreview {
  job: StudentImportJobDetail
  /** 后端只返回前 50 行；完整数据用 /rows 分页接口 */
  rows: StudentImportRowItem[]
}

/** POST /student-batch-imports/:jobId/confirm 响应 */
export interface StudentImportConfirmResult {
  jobId: string
  status: StudentImportStatus
  totalRows: number
  insertedRows: number
  skippedRows: number
  invalidRows: number
  completedAt: string | null
}

export type StudentImportJobListQuery = PaginationQuery

export interface StudentImportRowListQuery extends PaginationQuery {
  status?: StudentImportRowStatus
}

/** 回收站中的毕业批次 */
export interface RecycledGraduationBatchItem extends GraduationBatchItem {
  deletedAt: string
  daysLeft: number
}

export interface SoftDeleteGraduationBatchInput {
  password: string
}

export interface PurgeGraduationBatchInput {
  emailCode: string
}
