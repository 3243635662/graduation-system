import { PermissionCode } from '@graduation/shared'
import type {
  TeacherApplicationsOverview,
  TeacherShortlistHeaderDto,
  TopicPriorityView,
} from '@graduation/shared'
import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  saveShortlistSchema,
  saveTopicPrioritiesSchema,
  type SaveShortlistBody,
  type SaveTopicPrioritiesBody,
} from './selection.schema.js'
import { TeacherShortlistService } from './teacher-shortlist.service.js'

/** 双向选择 P3：教师申请查看与拟接收名单自动保存 */
@ApiTags('教师拟接收名单')
@ApiBearerAuth('access-token')
@Controller('selection')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class TeacherShortlistController {
  constructor(private readonly service: TeacherShortlistService) {}

  @Get('applications')
  @RequirePermissions(PermissionCode.SELECTION_SHORTLIST_MANAGE)
  @ApiOperation({ summary: '查询本人课题收到的申请与拟接收名单' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'object' } })
  listMyApplications(
    @CurrentUser() authUser: AuthUserContext,
    @Query('batchId') batchId?: string,
  ): Promise<TeacherApplicationsOverview> {
    return this.service.listMyApplications(batchId, authUser.userId)
  }

  @Get('topic-priorities')
  @RequirePermissions(PermissionCode.SELECTION_SHORTLIST_MANAGE)
  @ApiOperation({ summary: '查询本人课题的跨课题优先级' })
  listTopicPriorities(
    @CurrentUser() authUser: AuthUserContext,
    @Query('batchId') batchId?: string,
  ) {
    return this.service.listTopicPriorities(batchId, authUser.userId)
  }

  @Put('topic-priorities')
  @RequirePermissions(PermissionCode.SELECTION_SHORTLIST_MANAGE)
  @ApiOperation({ summary: '保存本人课题的跨课题优先级（D1 方案 A）' })
  saveTopicPriorities(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: saveTopicPrioritiesSchema }) body: SaveTopicPrioritiesBody,
  ): Promise<{ roundId: string | null; items: TopicPriorityView[] }> {
    return this.service.saveTopicPriorities(body, authUser.userId)
  }

  @Put('shortlists/:topicId')
  @RequirePermissions(PermissionCode.SELECTION_SHORTLIST_MANAGE)
  @ApiOperation({ summary: '自动保存拟接收名单（支持空名单与 revision CAS）' })
  @ApiSuccessResponse({ description: '保存成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 409, code: 40900, message: '名单版本冲突或已截止锁定' })
  saveShortlist(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: saveShortlistSchema }) body: SaveShortlistBody,
  ): Promise<TeacherShortlistHeaderDto> {
    return this.service.saveShortlist(params.id, body, authUser.userId)
  }
}
