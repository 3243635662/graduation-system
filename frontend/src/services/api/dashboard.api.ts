import { apiRequest } from '@/lib/api-client'
import type { DashboardSummary } from '@/services/types/dashboard.type'

/**
 * 工作台汇总接口
 *
 * 数据范围完全由后端按当前登录用户解析，前端不传组织或用户筛选条件。
 */
export function getDashboardSummary(): Promise<DashboardSummary> {
  return apiRequest<DashboardSummary>('/dashboard/summary', { method: 'GET' })
}
