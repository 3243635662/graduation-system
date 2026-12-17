/** 工作台汇总接口类型（与后端 /dashboard/summary 返回结构一致） */

export type DashboardBatchStatus = 'DRAFT' | 'UPCOMING' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'
export type DashboardImportRowStatus = 'VALID' | 'EXISTING' | 'INVALID'
export type DashboardFileProvider = 'LOCAL' | 'QINIU_S3'

export interface DashboardStatusCount {
  status: string
  count: number
}

export interface DashboardTrendPoint {
  /** YYYY-MM-DD */
  date: string
  count: number
}

export interface DashboardFileProviderStat {
  provider: DashboardFileProvider
  count: number
  /** 十进制字符串，避免 BigInt 精度丢失 */
  bytes: string
}

export interface DashboardAuditLogItem {
  id: string
  action: string
  targetType: string
  result: 'SUCCESS' | 'FAILURE'
  actorName: string
  createdAt: string
}

export interface DashboardImportJobItem {
  id: string
  type: string
  status: string
  fileName: string
  totalRows: number
  insertedRows: number
  invalidRows: number
  createdAt: string
}

export interface DashboardSummary {
  users: { total: number; active: number }
  students: number
  personnel: number
  batches: DashboardStatusCount[]
  importTrend: DashboardTrendPoint[]
  importRows: DashboardStatusCount[]
  files: DashboardFileProviderStat[]
  recentAuditLogs: DashboardAuditLogItem[]
  recentImportJobs: DashboardImportJobItem[]
}
