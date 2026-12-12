import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type { ImportCenterType } from '@graduation/shared'

export interface ImportJobItem {
  id: string
  type: string
  status: string
  batchId: string | null
  fileName: string
  totalRows: number
  validRows: number
  invalidRows: number
  insertedRows: number
  errorMessage: string | null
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

/** 下载模板：返回 Blob，由调用方触发浏览器下载 */
export async function downloadImportTemplate(
  type: ImportCenterType,
  format: 'xlsx' | 'csv' = 'xlsx',
): Promise<Blob> {
  const response = await fetch(`${API}/template?${toQueryParams({ type, format }).toString()}`, {
    credentials: 'include',
  })

  if (!response.ok) throw new Error('模板下载失败')

  return response.blob()
}

/** 上传预览：multipart，服务端保存预览数据但不写业务表 */
export function previewImport(input: {
  type: ImportCenterType
  batchId?: string
  organizationUnitId?: string
  file: File
}): Promise<{ job: ImportJobItem; rows: { list: ImportRowItem[]; total: number } }> {
  const body = new FormData()

  body.append('type', input.type)
  if (input.batchId) body.append('batchId', input.batchId)
  if (input.organizationUnitId) body.append('organizationUnitId', input.organizationUnitId)
  body.append('file', input.file)

  return apiRequest(`${API}/preview`, { method: 'POST', body })
}

export function getImportJob(jobId: string): Promise<ImportJobItem> {
  return apiRequest(`${API}/jobs/${jobId}`, { method: 'GET' })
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

export function confirmImport(jobId: string): Promise<ImportJobItem> {
  return apiRequest(`${API}/jobs/${jobId}/confirm`, { method: 'POST' })
}

export function cancelImport(jobId: string): Promise<ImportJobItem> {
  return apiRequest(`${API}/jobs/${jobId}/cancel`, { method: 'POST' })
}

/** 错误报告下载 URL（后端返回带 BOM 的 CSV） */
export function errorReportUrl(jobId: string): string {
  return `${API}/jobs/${jobId}/error-report`
}
