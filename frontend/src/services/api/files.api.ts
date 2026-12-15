import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type { FileRecordItem, FileRecordQuery, PaginatedData } from '@graduation/shared'

const API = '/files'

export function listFileRecords(query: FileRecordQuery): Promise<PaginatedData<FileRecordItem>> {
  return apiRequest<PaginatedData<FileRecordItem>>(`${API}/records`, {
    query: toQueryParams(query),
  })
}

export function deleteFileRecord(fileId: string): Promise<void> {
  return apiRequest<void>(`${API}/records/${fileId}`, { method: 'DELETE' })
}
