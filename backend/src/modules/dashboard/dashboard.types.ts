/** 工作台汇总接口的返回结构（日期由 Nest 序列化为 ISO 字符串） */

export interface DashboardStatusCount {
  status: string
  count: number
}

export interface DashboardTrendPoint {
  /** YYYY-MM-DD（UTC 日界） */
  date: string
  count: number
}

export interface DashboardFileProviderStat {
  provider: 'LOCAL' | 'QINIU_S3'
  count: number
  /** BigInt 转十进制字符串，避免 JSON 精度丢失 */
  bytes: string
}

export interface DashboardAuditLogItem {
  id: string
  action: string
  targetType: string
  result: 'SUCCESS' | 'FAILURE'
  actorName: string
  createdAt: Date
}

export interface DashboardImportJobItem {
  id: string
  type: string
  status: string
  fileName: string
  totalRows: number
  insertedRows: number
  invalidRows: number
  createdAt: Date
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
