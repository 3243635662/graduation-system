import { API_BASE_URL, API_TIMEOUT, LONG_RUNNING_API_TIMEOUT } from '@/constants/app-config'
import { getAccessToken } from '@/lib/access-token'
import { apiRequest } from '@/lib/api-client'
import { ApiError, toApiError, unwrapApiResponse } from '@/lib/api-response'
import { toQueryParams } from '@/lib/query'
import type { ImportRowEdit } from '@/services/api/import-center.api'
import type { ApiResponse, ApiValidationIssue } from '@/services/types/response.type'
import type { PaginatedData } from '@graduation/shared'
import axios, { isAxiosError, isCancel } from 'axios'

import type {
  BatchStudentItem,
  BatchStudentListQuery,
  CreateGraduationBatchInput,
  GraduationBatchDetail,
  GraduationBatchItem,
  GraduationBatchListQuery,
  GraduationBatchStatus,
  PurgeGraduationBatchInput,
  RecycledGraduationBatchItem,
  SoftDeleteGraduationBatchInput,
  StudentImportConfirmResult,
  StudentImportJobDetail,
  StudentImportJobItem,
  StudentImportJobListQuery,
  StudentImportPreview,
  StudentImportRowItem,
  StudentImportRowListQuery,
  StudentImportTemplateFormat,
} from '../types/graduation-batch.type'

/**
 * 毕业批次 / 批次学生名单 / 学生名单导入接口
 *
 * JSON 接口统一走 apiRequest（自动校验业务码 + 401 静默刷新重试）；
 * 二进制下载与 multipart 上传走 axios（apiRequest 只能解包 JSON）。
 */

// ——————————————————————————————————————————————
// 毕业批次
// ——————————————————————————————————————————————

export function listGraduationBatches(
  query: GraduationBatchListQuery,
): Promise<PaginatedData<GraduationBatchItem>> {
  return apiRequest<PaginatedData<GraduationBatchItem>>('/graduation-batches', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

export function createGraduationBatch(
  input: CreateGraduationBatchInput,
): Promise<GraduationBatchItem> {
  return apiRequest<GraduationBatchItem>('/graduation-batches', {
    method: 'POST',
    body: input,
  })
}

export function getGraduationBatch(id: string): Promise<GraduationBatchDetail> {
  return apiRequest<GraduationBatchDetail>(`/graduation-batches/${id}`, { method: 'GET' })
}

/** 移入回收站：需本人密码二次确认 */
export function softDeleteGraduationBatch(
  id: string,
  input: SoftDeleteGraduationBatchInput,
): Promise<GraduationBatchDetail> {
  return apiRequest<GraduationBatchDetail>(`/graduation-batches/${id}/soft-delete`, {
    method: 'POST',
    body: input,
  })
}

/** 回收站列表（30 天内） */
export function listRecycledGraduationBatches(query: {
  page: number
  pageSize: number
}): Promise<PaginatedData<RecycledGraduationBatchItem>> {
  return apiRequest<PaginatedData<RecycledGraduationBatchItem>>('/graduation-batch-recycle-bin', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

export function restoreGraduationBatch(id: string): Promise<GraduationBatchDetail> {
  return apiRequest<GraduationBatchDetail>(`/graduation-batch-recycle-bin/${id}/restore`, {
    method: 'POST',
  })
}

export function requestBatchPurgeCode(id: string, hvTicket: string) {
  return apiRequest<{ expiresIn: number; resendAfter: number }>(
    `/graduation-batch-recycle-bin/${id}/purge-code`,
    { method: 'POST', body: { hvTicket } },
  )
}

export function purgeGraduationBatch(
  id: string,
  input: PurgeGraduationBatchInput,
): Promise<{ id: string; purged: boolean }> {
  return apiRequest<{ id: string; purged: boolean }>(`/graduation-batch-recycle-bin/${id}/purge`, {
    method: 'POST',
    body: input,
  })
}

export function transitionGraduationBatch(
  id: string,
  status: GraduationBatchStatus,
): Promise<GraduationBatchItem> {
  return apiRequest<GraduationBatchItem>(`/graduation-batches/${id}/transition`, {
    method: 'POST',
    body: { status },
  })
}

export function listBatchStudents(
  batchId: string,
  query: BatchStudentListQuery,
): Promise<PaginatedData<BatchStudentItem>> {
  return apiRequest<PaginatedData<BatchStudentItem>>(`/graduation-batches/${batchId}/students`, {
    method: 'GET',
    query: toQueryParams(query),
  })
}

// ——————————————————————————————————————————————
// 导入任务
// ——————————————————————————————————————————————

export function listStudentImportJobs(
  batchId: string,
  query: StudentImportJobListQuery,
): Promise<PaginatedData<StudentImportJobItem>> {
  return apiRequest<PaginatedData<StudentImportJobItem>>(
    `/graduation-batches/${batchId}/student-imports`,
    {
      method: 'GET',
      query: toQueryParams(query),
    },
  )
}

export function getStudentImportJob(jobId: string): Promise<StudentImportJobDetail> {
  return apiRequest<StudentImportJobDetail>(`/student-batch-imports/${jobId}`, { method: 'GET' })
}

export function listStudentImportRows(
  jobId: string,
  query: StudentImportRowListQuery,
): Promise<PaginatedData<StudentImportRowItem>> {
  return apiRequest<PaginatedData<StudentImportRowItem>>(`/student-batch-imports/${jobId}/rows`, {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 保存名单预览行的单元格改动并整批重校验 */
export function updateStudentImportRows(
  jobId: string,
  version: number,
  edits: ImportRowEdit[],
): Promise<{ job: StudentImportJobDetail; rows: StudentImportRowItem[] }> {
  return apiRequest(`/student-batch-imports/${jobId}/rows`, {
    method: 'PATCH',
    body: { version, edits },
    timeout: LONG_RUNNING_API_TIMEOUT,
  })
}

/** 确认导入（无请求体） */
export function confirmStudentImport(jobId: string): Promise<StudentImportConfirmResult> {
  return apiRequest<StudentImportConfirmResult>(`/student-batch-imports/${jobId}/confirm`, {
    method: 'POST',
    timeout: LONG_RUNNING_API_TIMEOUT,
  })
}

/** 取消导入任务（无请求体） */
export function cancelStudentImport(jobId: string): Promise<StudentImportJobDetail> {
  return apiRequest<StudentImportJobDetail>(`/student-batch-imports/${jobId}/cancel`, {
    method: 'POST',
  })
}

// ——————————————————————————————————————————————
// multipart 上传（解析预览）
// ——————————————————————————————————————————————

export interface UploadImportOptions {
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

/**
 * 上传名单文件并触发后端解析校验
 *
 * 字段名固定为 `file`，不附带任何其它字段；支持上传进度与 AbortSignal 取消。
 */
export async function previewStudentImport(
  batchId: string,
  file: File,
  options: UploadImportOptions = {},
): Promise<StudentImportPreview> {
  const formData = new FormData()
  formData.append('file', file)

  const token = getAccessToken()

  try {
    const response = await axios.post<ApiResponse<StudentImportPreview>>(
      `/graduation-batches/${batchId}/student-imports/preview`,
      formData,
      {
        baseURL: API_BASE_URL,
        timeout: Math.max(API_TIMEOUT ?? 5000, LONG_RUNNING_API_TIMEOUT),
        withCredentials: true,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: options.signal,
        onUploadProgress: (event) => {
          if (!options.onProgress || !event.total) return
          const percent = Math.min(100, Math.round((event.loaded / event.total) * 100))
          options.onProgress(percent)
        },
      },
    )

    return unwrapApiResponse(response.data)
  } catch (error) {
    if (isCancel(error)) {
      throw error
    }

    throw toApiErrorFromAxios(error)
  }
}

// ——————————————————————————————————————————————
// 二进制下载
// ——————————————————————————————————————————————

/** 下载导入模板（xlsx / csv），成功后直接触发浏览器保存 */
export async function downloadStudentImportTemplate(
  batchId: string,
  format: StudentImportTemplateFormat,
): Promise<void> {
  await downloadBinary(
    `/graduation-batches/${batchId}/student-imports/template`,
    { format },
    `student-import-template.${format}`,
  )
}

/** 下载导入任务的错误报告（CSV） */
export async function downloadStudentImportErrorReport(jobId: string): Promise<void> {
  await downloadBinary(
    `/student-batch-imports/${jobId}/error-report`,
    {},
    `student-import-${jobId}-errors.xlsx`,
  )
}

/**
 * 统一的二进制下载
 *
 * apiRequest 只能解包 JSON，因此这里用 axios + responseType: 'blob'，
 * 并在成功后用 URL.createObjectURL + <a download> 触发浏览器保存。
 */
async function downloadBinary(
  path: string,
  query: Record<string, string>,
  fallbackFileName: string,
): Promise<void> {
  const token = getAccessToken()

  try {
    const response = await axios.get<Blob>(path, {
      baseURL: API_BASE_URL,
      timeout: Math.max(API_TIMEOUT ?? 5000, 60_000),
      withCredentials: true,
      responseType: 'blob',
      params: query,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })

    const fileName =
      parseContentDispositionFileName(response.headers['content-disposition']) ?? fallbackFileName

    triggerBrowserDownload(response.data, fileName)
  } catch (error) {
    if (isCancel(error)) {
      throw error
    }

    throw await toApiErrorFromBlobResponse(error)
  }
}

/**
 * 从 content-disposition 解析文件名
 *
 * 优先使用 RFC 5987 的 `filename*=UTF-8''xxx`，其次退回 `filename="xxx"`。
 */
export function parseContentDispositionFileName(header: unknown): string | null {
  if (typeof header !== 'string' || header.trim() === '') return null

  const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header)

  if (encoded?.[1]) {
    const raw = encoded[1].trim().replace(/^"|"$/g, '')

    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }

  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header)

  return plain?.[1]?.trim() ?? null
}

/** 用临时链接触发浏览器下载，随后释放 ObjectURL */
function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = fileName
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()

  // 立即 revoke 在部分浏览器会让下载中断，延后一拍再释放
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 0)
}

// ——————————————————————————————————————————————
// 错误转换
// ——————————————————————————————————————————————

function isApiErrorBody(value: unknown): value is Partial<ApiResponse<unknown>> {
  if (typeof value !== 'object' || value === null) return false

  const body = value as Record<string, unknown>

  return typeof body.code === 'number' && typeof body.message === 'string'
}

function toApiErrorFromBody(body: Partial<ApiResponse<unknown>>, status?: number): ApiError {
  const issues = Array.isArray(body.data) ? (body.data as ApiValidationIssue[]) : []

  return new ApiError(body.code as number, body.message as string, issues, status)
}

/** axios JSON 请求失败时统一转换为 ApiError */
function toApiErrorFromAxios(error: unknown): Error {
  return toApiError(error)
}

/**
 * blob 请求失败时，错误体同样是 Blob，需要先读成文本再尝试解析 JSON。
 */
async function toApiErrorFromBlobResponse(error: unknown): Promise<Error> {
  if (!isAxiosError(error) || !error.response) return toApiError(error)

  const data: unknown = error.response.data

  if (data instanceof Blob) {
    try {
      const text = await data.text()
      const parsed: unknown = JSON.parse(text)

      if (isApiErrorBody(parsed)) {
        return toApiErrorFromBody(parsed, error.response.status)
      }
    } catch {
      // 非 JSON 错误体：转换为统一的友好错误，避免把原始报文展示给用户
    }

    return toApiError(error)
  }

  if (isApiErrorBody(data)) {
    return toApiErrorFromBody(data, error.response.status)
  }

  return toApiError(error)
}
