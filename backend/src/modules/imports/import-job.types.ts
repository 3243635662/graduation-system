import type {
  ImportJobStatus,
  ImportRowStatus,
  ImportType,
  StorageProvider,
} from '../../../generated/prisma/client.js'
import type { ImportJobModel, ImportRowModel } from '../../../generated/prisma/models.js'
import { toSizeBytesString } from '../storage/storage-size.util.js'
import type { ParseIssue } from './spreadsheet.parser.js'

/** 导入任务对外结构；文件元数据为任务快照，源文件删除后仍可展示 */
export interface ImportJobDto {
  id: string
  type: ImportType
  status: ImportJobStatus
  version: number
  batchId: string | null
  fileId: string | null
  fileName: string
  fileSizeBytes: string
  fileSha256: string | null
  provider: StorageProvider
  totalRows: number
  validRows: number
  existingRows: number
  invalidRows: number
  insertedRows: number
  skippedRows: number
  sheetNames: string[]
  parseErrors: ParseIssue[]
  errorMessage: string | null
  createdById: string
  createdAt: string
  previewedAt: string | null
  confirmedAt: string | null
  completedAt: string | null
}

/**
 * 通用导入行 DTO。
 *
 * 花名册字段保持兼容展示；其他业务类型的字段放在 data 中，
 * 由各业务模板自行解释，避免为每种导入再建一套行表。
 */
export interface ImportRowDto {
  id: string
  rowNumber: number
  sheetName: string | null
  studentNo: string
  realName: string | null
  departmentCode: string | null
  majorCode: string | null
  classCode: string | null
  status: ImportRowStatus
  errorCode: string | null
  errorMessage: string | null
  studentProfileId: string | null
  data: Record<string, unknown>
}

function readJsonArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function toImportJobDto(job: ImportJobModel): ImportJobDto {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    version: job.version,
    batchId: job.batchId,
    fileId: job.fileId,
    fileName: job.fileName,
    fileSizeBytes: toSizeBytesString(job.fileSizeBytes),
    fileSha256: job.fileSha256,
    provider: job.provider,
    totalRows: job.totalRows,
    validRows: job.validRows,
    existingRows: job.existingRows,
    invalidRows: job.invalidRows,
    insertedRows: job.insertedRows,
    skippedRows: job.skippedRows,
    sheetNames: readJsonArray<string>(job.sheetNames),
    parseErrors: readJsonArray<ParseIssue>(job.parseErrors),
    errorMessage: job.errorMessage,
    createdById: job.createdById,
    createdAt: job.createdAt.toISOString(),
    previewedAt: job.previewedAt?.toISOString() ?? null,
    confirmedAt: job.confirmedAt?.toISOString() ?? null,
    completedAt: job.completedAt?.toISOString() ?? null,
  }
}

export function toImportRowDto(row: ImportRowModel): ImportRowDto {
  const normalized = (row.normalizedData ?? {}) as Record<string, unknown>

  return {
    id: row.id,
    rowNumber: row.rowNumber,
    sheetName: row.sheetName,
    studentNo: typeof normalized['studentNo'] === 'string' ? normalized['studentNo'] : '',
    realName: typeof normalized['realName'] === 'string' ? normalized['realName'] : null,
    departmentCode:
      typeof normalized['departmentCode'] === 'string' ? normalized['departmentCode'] : null,
    majorCode: typeof normalized['majorCode'] === 'string' ? normalized['majorCode'] : null,
    classCode: typeof normalized['classCode'] === 'string' ? normalized['classCode'] : null,
    status: row.status,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    studentProfileId: row.studentProfileId,
    data: normalized,
  }
}
