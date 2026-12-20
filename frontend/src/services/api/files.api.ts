import { apiFetch, apiRequest } from '@/lib/api-client'
import { toApiError, unwrapApiResponse } from '@/lib/api-response'
import { toQueryParams } from '@/lib/query'
import type { ApiResponse } from '@/services/types/response.type'
import type { FileRecordItem, FileRecordQuery, PaginatedData } from '@graduation/shared'

const API = '/files'

/**
 * 通用附件上传成功后返回的文件元数据。
 * 与后端 FileObjectDto 保持一致；不包含 objectKey、bucket 等物理位置信息。
 */
export interface UploadedFile {
  id: string
  originalName: string
  mimeType: string
  extension: string
  /** BigInt 转为十进制字符串 */
  sizeBytes: string
  sha256: string | null
  purpose: string
  status: string
  provider: 'LOCAL' | 'QINIU_S3'
  uploadedAt: string | null
  createdAt: string
}

export function listFileRecords(query: FileRecordQuery): Promise<PaginatedData<FileRecordItem>> {
  return apiRequest<PaginatedData<FileRecordItem>>(`${API}/records`, {
    query: toQueryParams(query),
  })
}

export function deleteFileRecord(fileId: string): Promise<void> {
  return apiRequest<void>(`${API}/records/${fileId}`, { method: 'DELETE' })
}

/** 取回文件记录对应的原始文件（本地磁盘或七牛云均可取回） */
export function downloadFileRecord(fileId: string): Promise<Blob> {
  return apiFetch<Blob, 'blob'>(`${API}/records/${fileId}/content`, {
    method: 'GET',
    responseType: 'blob',
  })
}

/**
 * 上传通用附件。
 *
 * 通用 HTTP 端点只允许 GENERAL_ATTACHMENT；论文、开题等业务文件必须由
 * 对应业务模块完成授权后自行调用业务接口，不能通过这里放开用途参数。
 */
export async function uploadFile(file: File): Promise<UploadedFile> {
  const formData = new FormData()

  formData.append('file', file)

  try {
    const response = await apiFetch<ApiResponse<UploadedFile>>(
      `${API}?purpose=GENERAL_ATTACHMENT`,
      { method: 'POST', body: formData },
    )

    return unwrapApiResponse(response)
  } catch (error) {
    throw toApiError(error)
  }
}
