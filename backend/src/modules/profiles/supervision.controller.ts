import { PermissionCode } from '@graduation/shared'
import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { validationIssuesSchema } from '../../common/openapi/validation-issues.schema.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import {
  organizationForbidden,
  OrganizationScopeService,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  assignSupervisionSchema,
  reassignSupervisionSchema,
  revokeSupervisionSchema,
  supervisionIdParamSchema,
  supervisionQuerySchema,
  type AssignSupervisionBody,
  type ReassignSupervisionBody,
  type RevokeSupervisionBody,
  type SupervisionQuery,
} from './supervision.schema.js'
import { SupervisionService } from './supervision.service.js'

/** 师生指导关系：所有来源统一走同一服务 */
@ApiTags('师生指导关系')
@ApiBearerAuth('access-token')
@Controller('supervisions')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class SupervisionController {
  constructor(
    private readonly service: SupervisionService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  @Get()
  @RequirePermissions(PermissionCode.SUPERVISION_READ)
  @ApiOperation({ summary: '分页查询生效的指导关系' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async list(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(supervisionQuerySchema) query: SupervisionQuery,
  ) {
    const scope = await this.resolveScope(authUser.userId, PermissionCode.SUPERVISION_READ)

    return this.service.list(query, scope)
  }

  @Get('history')
  @RequirePermissions(PermissionCode.SUPERVISION_READ)
  @ApiOperation({ summary: '分页查询指导关系撤销/改派历史' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async listHistory(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(supervisionQuerySchema) query: SupervisionQuery,
  ) {
    const scope = await this.resolveScope(authUser.userId, PermissionCode.SUPERVISION_READ)

    return this.service.listHistory(query, scope)
  }

  @Post()
  @RequirePermissions(PermissionCode.SUPERVISION_ASSIGN)
  @ApiOperation({ summary: '建立指导关系（同一批次主指导教师唯一）' })
  @ApiSuccessResponse({ status: 201, description: '建立成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({
    status: 400,
    code: 40001,
    message: '参数校验失败或教师人数已达上限',
    dataSchema: validationIssuesSchema,
  })
  @ApiErrorResponse({ status: 409, code: 40900, message: '该学生已存在同类型指导关系' })
  async assign(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: assignSupervisionSchema }) body: AssignSupervisionBody,
  ) {
    const scope = await this.resolveScope(authUser.userId, PermissionCode.SUPERVISION_ASSIGN)

    return this.service.assign(body, authUser.userId, undefined, scope)
  }

  @Delete(':id')
  @RequirePermissions(PermissionCode.SUPERVISION_REVOKE)
  @ApiOperation({ summary: '撤销指导关系并写入历史' })
  @ApiSuccessResponse({ description: '撤销成功', dataSchema: { type: 'string' } })
  async revoke(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: supervisionIdParamSchema }) params: IdParam,
    @Body({ schema: revokeSupervisionSchema }) body: RevokeSupervisionBody,
  ) {
    const scope = await this.resolveScope(authUser.userId, PermissionCode.SUPERVISION_REVOKE)

    return this.service.revoke(params.id, body.reason, authUser.userId, scope)
  }

  @Patch(':id/reassign')
  @RequirePermissions(PermissionCode.SUPERVISION_REASSIGN)
  @ApiOperation({ summary: '改派指导教师（事务内先撤销旧关系再建立新关系）' })
  @ApiSuccessResponse({ description: '改派成功', dataSchema: { type: 'object' } })
  async reassign(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: reassignSupervisionSchema }) body: ReassignSupervisionBody,
  ) {
    const scope = await this.resolveScope(authUser.userId, PermissionCode.SUPERVISION_REASSIGN)

    return this.service.reassign(params.id, body, authUser.userId, scope)
  }

  /** NONE 必须显式拒绝，ALL/SUBTREE 由 Service 落到 Prisma where 与写前校验 */
  private async resolveScope(
    actorId: string,
    permissionCode: PermissionCode,
  ): Promise<OrganizationScope> {
    const scope = await this.scopeService.resolve(actorId, permissionCode)

    if (scope.kind === 'NONE') {
      throw organizationForbidden('没有可用的指导关系组织范围')
    }

    return scope
  }
}
