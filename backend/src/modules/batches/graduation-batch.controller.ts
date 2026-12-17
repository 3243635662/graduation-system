import { PermissionCode } from '@graduation/shared'
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Request } from 'express'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator.js'
import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import {
  organizationForbidden,
  OrganizationScopeService,
} from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { OrganizationService } from '../rbac/organizations/organization.service.js'
import {
  batchStudentListQuerySchema,
  createGraduationBatchSchema,
  graduationBatchListQuerySchema,
  softDeleteBatchSchema,
  transitionGraduationBatchSchema,
  type SoftDeleteBatchBody,
  type BatchStudentListQuery,
  type CreateGraduationBatchBody,
  type GraduationBatchListQuery,
  type TransitionGraduationBatchBody,
} from './graduation-batch.schema.js'
import { GraduationBatchService } from './graduation-batch.service.js'

/**
 * 毕业批次与批次学生名单。
 *
 * - 批次创建与状态流转只允许全校范围管理员；
 * - 名单读取按操作者组织范围裁剪，不做内存过滤；
 * - 平台超级管理员没有这些业务权限码，无法访问。
 */
@ApiTags('毕业批次')
@ApiBearerAuth('access-token')
@Controller('graduation-batches')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class GraduationBatchController {
  constructor(
    private readonly service: GraduationBatchService,
    private readonly scopeService: OrganizationScopeService,
    private readonly organizationService: OrganizationService,
  ) {}

  @Get()
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_READ)
  @ApiOperation({ summary: '分页查询毕业批次' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有查看毕业批次的权限' })
  async list(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(graduationBatchListQuerySchema) query: GraduationBatchListQuery,
  ) {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.GRADUATION_BATCH_READ,
    )

    if (scope.kind === 'NONE') {
      throw organizationForbidden('没有可用的毕业批次组织范围')
    }

    return this.service.list(query, scope)
  }

  @Post()
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_CREATE)
  @ApiOperation({ summary: '创建毕业批次（仅全校范围管理员）' })
  @ApiSuccessResponse({ status: 201, description: '创建成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '只有全校范围管理员可以创建毕业批次' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '批次编码已存在' })
  async create(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: createGraduationBatchSchema }) body: CreateGraduationBatchBody,
  ) {
    await this.assertSchoolWide(authUser.userId, PermissionCode.GRADUATION_BATCH_CREATE)

    return this.service.create(body, authUser.userId)
  }

  @Get(':id')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_READ)
  @ApiOperation({ summary: '毕业批次详情（含学生数与是否可导入）' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '毕业批次不存在' })
  async findOne(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.GRADUATION_BATCH_READ,
    )

    if (scope.kind === 'NONE') {
      throw organizationForbidden('没有可用的毕业批次组织范围')
    }

    return this.service.findScopedDetail(params.id, scope)
  }

  @Post(':id/transition')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_TRANSITION)
  @ApiOperation({ summary: '流转批次状态（只能按固定顺序前进）' })
  @ApiSuccessResponse({ description: '流转成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '只有全校范围管理员可以流转批次状态' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '批次状态不允许该流转' })
  async transition(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: transitionGraduationBatchSchema }) body: TransitionGraduationBatchBody,
  ) {
    await this.assertSchoolWide(authUser.userId, PermissionCode.GRADUATION_BATCH_TRANSITION)

    return this.service.transition(params.id, body.status, authUser.userId)
  }

  @Get(':id/students')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_READ)
  @ApiOperation({ summary: '分页查询批次学生名单（按操作者组织范围裁剪）' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有可用的批次名单组织范围' })
  async listStudents(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @PaginatedQuery(batchStudentListQuerySchema) query: BatchStudentListQuery,
  ) {
    const classIds = await this.resolveClassIds(
      authUser.userId,
      PermissionCode.GRADUATION_BATCH_STUDENT_READ,
      query,
    )

    return this.service.listStudents({
      batchId: params.id,
      page: query.page,
      pageSize: query.pageSize,
      classIds,
      keyword: query.keyword,
      studentNo: query.studentNo,
      realName: query.realName,
      departmentId: query.departmentId,
      majorId: query.majorId,
      classId: query.classId,
    })
  }

  @Post(':id/soft-delete')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_DELETE)
  @UseGuards(RateLimitGuard)
  @RateLimit({
    windowMs: 10 * 60_000,
    limit: 8,
    message: '密码验证尝试过于频繁，请稍后再试',
    keyBy: (req) =>
      `batch-soft-delete:${(req as Request & { user?: AuthUserContext }).user?.userId ?? req.ip ?? 'unknown'}`,
  })
  @ApiOperation({ summary: '将批次移入回收站（需本人密码二次确认）' })
  @ApiSuccessResponse({ description: '已移入回收站', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 401, code: 40100, message: '当前密码不正确' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '只有全校范围管理员可以删除批次' })
  async softDelete(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: softDeleteBatchSchema }) body: SoftDeleteBatchBody,
  ) {
    await this.assertSchoolWide(authUser.userId, PermissionCode.GRADUATION_BATCH_DELETE)
    await this.service.verifyActorPassword(authUser.userId, body.password)

    return this.service.softDelete(params.id, authUser.userId)
  }

  private async assertSchoolWide(actorId: string, permissionCode: PermissionCode): Promise<void> {
    const scope = await this.scopeService.resolve(actorId, permissionCode)

    if (scope.kind === 'ALL') return

    if (
      scope.kind === 'SUBTREE' &&
      (await this.organizationService.hasSchoolNode(scope.orgUnitIds))
    ) {
      return
    }

    throw new ForbiddenException({
      code: 40300,
      data: null,
      message: '只有全校范围的管理员可以执行该操作',
    })
  }

  /** 查询参数只能在授权范围内收窄；没有范围时直接 403，绝不退化为全量 */
  private async resolveClassIds(
    actorId: string,
    permissionCode: PermissionCode,
    query: BatchStudentListQuery,
  ): Promise<string[] | null> {
    const scope = await this.scopeService.resolve(actorId, permissionCode)

    if (scope.kind === 'NONE') {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有可用的批次名单组织范围',
      })
    }

    if (scope.kind === 'ALL') return null

    const allowed = new Set(scope.orgUnitIds)
    const narrowedBy = query.classId ?? query.majorId ?? query.departmentId

    if (narrowedBy === undefined) return [...allowed]

    await this.scopeService.assertOrgUnitAccess(actorId, permissionCode, narrowedBy)

    const subtree = await this.organizationService.getSubtreeIds(narrowedBy)
    const narrowed = subtree.filter((id) => allowed.has(id))

    if (narrowed.length === 0) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '目标组织不在授权范围内',
      })
    }

    return narrowed
  }
}
