import { LONG_RUNNING_API_TIMEOUT } from '@/constants/app-config'
import { apiFetch, apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type { ImportCenterType } from '@graduation/shared'

export interface ImportJobItem {
  id: string
  type: string
  status: string
  version: number
  batchId: string | null
  fileId: string | null
  fileName: string
  /** 源文件实际存储位置，下载时按此读取，不随默认 Provider 改变 */
  provider: 'LOCAL' | 'QINIU_S3'
  totalRows: number
  validRows: number
  existingRows: number
  invalidRows: number
  insertedRows: number
  skippedRows: number
  errorMessage: string | null
  createdAt: string
  createdById: string
}

/** 预览阶段的单元格改动 */
export interface ImportRowEdit {
  rowNumber: number
  values: Record<string, string>
}

export interface ImportRowItem {
  id: string
  rowNumber: number
  status: 'VALID' | 'EXISTING' | 'INVALID'
  errorCode: string | null
  errorMessage: string | null
  /** 各业务类型的规范化字段 */
  data: Record<string, unknown>
}

const API = '/import-center'

/** 下载模板：使用 apiFetch 自动携带 API_BASE_URL 与 AccessToken，返回 Blob */
export async function downloadImportTemplate(
  type: ImportCenterType,
  format: 'xlsx' | 'csv' = 'xlsx',
): Promise<Blob> {
  return apiFetch<Blob, 'blob'>(`${API}/template`, {
    method: 'GET',
    query: { type, format },
    responseType: 'blob',
  })
}

/** 上传预览：multipart，服务端保存预览数据但不写业务表 */
export function previewImport(input: {
  type: ImportCenterType
  batchId?: string
  organizationUnitId?: string
  overwriteExisting?: boolean
  file: File
}): Promise<{ job: ImportJobItem; rows: { list: ImportRowItem[]; total: number } }> {
  const body = new FormData()

  body.append('type', input.type)
  if (input.batchId) body.append('batchId', input.batchId)
  if (input.organizationUnitId) body.append('organizationUnitId', input.organizationUnitId)
  body.append('overwriteExisting', String(input.overwriteExisting === true))
  body.append('file', input.file)

  return apiRequest(`${API}/preview`, {
    method: 'POST',
    body,
    timeout: LONG_RUNNING_API_TIMEOUT,
  })
}

export function getImportJob(jobId: string): Promise<ImportJobItem> {
  return apiRequest(`${API}/jobs/${jobId}`, { method: 'GET' })
}

/** 查询导入历史（按业务类型） */
export function listImportJobs(
  type: ImportCenterType,
  query: { page: number; pageSize: number },
): Promise<{
  list: ImportJobItem[]
  total: number
  page: number
  pageSize: number
  pageCount: number
}> {
  return apiRequest(`${API}/jobs`, {
    method: 'GET',
    query: toQueryParams({ ...query, type }),
  })
}

export function listImportRows(
  jobId: string,
  query: { page: number; pageSize: number; status?: ImportRowItem['status'] },
): Promise<{ list: ImportRowItem[]; total: number; page: number; pageSize: number }> {
  return apiRequest(`${API}/jobs/${jobId}/rows`, {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 保存单元格改动并整批重校验（含文件内去重） */
export function updateImportRows(
  jobId: string,
  version: number,
  edits: ImportRowEdit[],
  overwriteExisting?: boolean,
): Promise<{ job: ImportJobItem; rows: { list: ImportRowItem[]; total: number } }> {
  return apiRequest(`${API}/jobs/${jobId}/rows`, {
    method: 'PATCH',
    body: { version, edits, overwriteExisting },
    timeout: LONG_RUNNING_API_TIMEOUT,
  })
}

export function confirmImport(
  jobId: string,
  overwriteExisting?: boolean,
): Promise<{
  job: ImportJobItem
  insertedRows: number
  skippedRows: number
  updatedRows?: number
}> {
  return apiRequest(`${API}/jobs/${jobId}/confirm`, {
    method: 'POST',
    body: { overwriteExisting },
    timeout: LONG_RUNNING_API_TIMEOUT,
  })
}

export function cancelImport(jobId: string): Promise<ImportJobItem> {
  return apiRequest(`${API}/jobs/${jobId}/cancel`, { method: 'POST' })
}

/** 下载错误报告（CSV）：携带 AccessToken */
export function downloadImportErrorReport(jobId: string): Promise<Blob> {
  return apiFetch<Blob, 'blob'>(`${API}/jobs/${jobId}/error-report`, {
    method: 'GET',
    responseType: 'blob',
  })
}

/** 导入记录的完整异常行（服务端按状态取全量，不受预览分页影响） */
export function listImportInvalidRows(jobId: string): Promise<ImportRowItem[]> {
  return apiRequest(`${API}/jobs/${jobId}/invalid-rows`, { method: 'GET' })
}

/** 删除本人创建的导入记录，并附带删除其源文件 */
export async function deleteImportJob(jobId: string): Promise<void> {
  await apiRequest<{ id: string }>(`${API}/jobs/${jobId}`, { method: 'DELETE' })
}

/** 下载该次导入上传的原始文件（本地磁盘或七牛云均可取回） */
export function downloadImportSource(jobId: string): Promise<Blob> {
  return apiFetch<Blob, 'blob'>(`${API}/jobs/${jobId}/source`, {
    method: 'GET',
    responseType: 'blob',
  })
}
