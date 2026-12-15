/** 文件记录展示项 */
export interface FileRecordItem {
  id: string
  originalName: string
  purpose: string
  provider: 'LOCAL' | 'QINIU_S3'
  status: string
  sizeBytes: string
  uploadedById: string
  uploadedByName: string
  isTemporary: boolean
  createdAt: string
  uploadedAt: string | null
  deletedAt: string | null
}

/** 文件记录分页查询 */
export interface FileRecordQuery {
  page: number
  pageSize: number
  status?: string
  purpose?: string
  keyword?: string
}
