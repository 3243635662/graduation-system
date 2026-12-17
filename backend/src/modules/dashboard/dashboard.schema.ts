import { z } from 'zod'

/**
 * 工作台汇总查询参数
 *
 * days 只控制导入趋势窗口，默认 14 天，最多 30 天；
 * 所有统计范围都由当前用户的授权范围决定，不接受前端传入的组织/用户筛选。
 */
export const dashboardSummaryQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(30).default(14),
})

export type DashboardSummaryQuery = z.infer<typeof dashboardSummaryQuerySchema>
