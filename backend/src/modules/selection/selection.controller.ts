import { PermissionCode } from '@graduation/shared'
import type {
  SelectionParticipationItem,
  SelectionRoundDetail,
  SelectionRoundItem,
  SelectionRoundQuery,
} from '@graduation/shared'
import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  configureParticipationsSchema,
  createSelectionRoundSchema,
  selectionRoundQuerySchema,
  unlockParticipationsSchema,
  updateSelectionRoundSchema,
  type ConfigureParticipationsBody,
  type CreateSelectionRoundBody,
  type SelectionRoundQuery as SelectionRoundQueryBody,
  type UnlockParticipationsBody,
  type UpdateSelectionRoundBody,
} from './selection.schema.js'
import { SelectionService } from './selection.service.js'
import { StudentPreferenceService } from './student-preference.service.js'

/** 双向选择 P1：选择轮次与参与范围配置 */
@ApiTags('双向选择轮次与参与范围')
@ApiBearerAuth('access-token')
@Controller('selection/rounds')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class SelectionController {
  constructor(
    private readonly service: SelectionService,
    private readonly scopeService: OrganizationScopeService,
    private readonly preferenceService: StudentPreferenceService,
  ) {}

  @Get()
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  @ApiOperation({ summary: '分页查询授权范围内的选择轮次' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async list(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(selectionRoundQuerySchema) query: SelectionRoundQueryBody,
  ): Promise<{
    list: SelectionRoundItem[]
    total: number
    page: number
    pageSize: number
    pageCount: number
  }> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_READ,
    )

    return this.service.list(query as SelectionRoundQuery, scope)
  }

  @Get(':id')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  @ApiOperation({ summary: '查询选择轮次详情与参与学生名单' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有可用的选择轮次组织范围' })
  async findOne(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<SelectionRoundDetail> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_READ,
    )

    return this.service.findDetail(params.id, scope)
  }

  @Get(':id/participations')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  @ApiOperation({ summary: '查询授权范围内的参与学生名单' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'array', items: {} } })
  async listParticipations(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<SelectionParticipationItem[]> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_READ,
    )

    return this.service.listParticipations(params.id, scope)
  }

  @Post()
  @RequirePermissions(PermissionCode.SELECTION_ROUND_MANAGE)
  @ApiOperation({ summary: '创建选择轮次并配置阶段时间' })
  @ApiSuccessResponse({ status: 201, description: '创建成功', dataSchema: { type: 'object' } })
  async create(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: createSelectionRoundSchema }) body: CreateSelectionRoundBody,
  ): Promise<SelectionRoundDetail> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_MANAGE,
    )

    return this.service.create(body, authUser.userId, scope)
  }

  @Patch(':id')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_MANAGE)
  @ApiOperation({ summary: '修改尚未锁定参与范围的选择轮次时间' })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  async update(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateSelectionRoundSchema }) body: UpdateSelectionRoundBody,
  ): Promise<SelectionRoundDetail> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_MANAGE,
    )

    return this.service.update(params.id, body, authUser.userId, scope)
  }

  @Put(':id/participations')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_MANAGE)
  @ApiOperation({ summary: '显式配置参与学生及选择模式（可选同时锁定）' })
  @ApiSuccessResponse({ description: '配置成功', dataSchema: { type: 'object' } })
  async configureParticipations(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: configureParticipationsSchema }) body: ConfigureParticipationsBody,
  ): Promise<SelectionRoundDetail> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_MANAGE,
    )

    return this.service.configureParticipations(params.id, body, authUser.userId, scope)
  }

  @Post(':id/lock-participations')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_MANAGE)
  @ApiOperation({ summary: '锁定参与范围' })
  @ApiSuccessResponse({ description: '锁定成功', dataSchema: { type: 'object' } })
  async lockParticipations(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<SelectionRoundDetail> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_MANAGE,
    )

    return this.service.lockParticipations(params.id, authUser.userId, scope)
  }

  @Get(':id/preferences')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  @ApiOperation({ summary: '查询轮次内学生志愿提交情况（按组织范围）' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'array', items: {} } })
  async listRoundPreferences(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_READ,
    )

    return this.preferenceService.listRoundPreferences(params.id, scope)
  }

  @Post(':id/unlock-participations')
  @RequirePermissions(PermissionCode.SELECTION_PARTICIPATION_UNLOCK)
  @ApiOperation({ summary: '特殊解锁参与范围（必须填写原因并审计）' })
  @ApiSuccessResponse({ description: '解锁成功', dataSchema: { type: 'object' } })
  async unlockParticipations(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: unlockParticipationsSchema }) body: UnlockParticipationsBody,
  ): Promise<SelectionRoundDetail> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_PARTICIPATION_UNLOCK,
    )

    return this.service.unlockParticipations(params.id, body.reason, authUser.userId, scope)
  }
}
