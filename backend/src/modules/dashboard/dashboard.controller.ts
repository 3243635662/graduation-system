import { Controller, Get, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { SchemaObject } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { dashboardSummaryQuerySchema, type DashboardSummaryQuery } from './dashboard.schema.js'
import { DashboardService } from './dashboard.service.js'

const summarySchema: SchemaObject = {
  type: 'object',
  properties: {
    users: {
      type: 'object',
      properties: { total: { type: 'integer' }, active: { type: 'integer' } },
    },
    students: { type: 'integer' },
    personnel: { type: 'integer' },
    batches: { type: 'array', items: { type: 'object' } },
    importTrend: { type: 'array', items: { type: 'object' } },
    importRows: { type: 'array', items: { type: 'object' } },
    files: { type: 'array', items: { type: 'object' } },
    recentAuditLogs: { type: 'array', items: { type: 'object' } },
    recentImportJobs: { type: 'array', items: { type: 'object' } },
  },
}

/**
 * 工作台
 *
 * 面向所有已登录角色，因此类级 @RequirePermissions() 不附加单一权限码：
 * 教师/学生当前没有独立功能权限，不能因此被挡在工作台之外。
 * 每项统计在服务层按对应已有权限码解析数据范围，无范围时收敛到本人数据。
 */
@ApiTags('工作台')
@ApiBearerAuth('access-token')
@Controller('dashboard')
@UseGuards(AccessTokenGuard, PermissionsGuard)
@RequirePermissions()
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @ApiOperation({
    summary: '工作台汇总数据',
    description:
      '用户/学生/教职工数量、批次与导入状态分布、近 N 天导入趋势、文件占用与最近记录。' +
      '全部数据按当前用户的授权范围返回，无法解析范围时只返回本人相关数据。',
  })
  @ApiSuccessResponse({ dataSchema: summarySchema, description: '汇总查询成功' })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有访问工作台的权限' })
  summary(
    @CurrentUser() authUser: AuthUserContext,
    @Query({ schema: dashboardSummaryQuerySchema }) query: DashboardSummaryQuery,
  ) {
    return this.dashboardService.summary(authUser.userId, query)
  }
}
