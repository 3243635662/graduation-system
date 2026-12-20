import { PermissionCode } from '@graduation/shared'
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common'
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
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { OrganizationService } from '../rbac/organizations/organization.service.js'
import { StudentActivationService } from './student-activation.service.js'
import {
  bindStudentProfileSchema,
  correctEmailSchema,
  createStudentProfileSchema,
  sendActivationSchema,
  studentProfileListQuerySchema,
  transferStudentProfileSchema,
  updateEnrollmentStatusSchema,
  updateStudentProfileSchema,
  type BindStudentProfileBody,
  type CorrectEmailBody,
  type CreateStudentProfileBody,
  type SendActivationBody,
  type StudentProfileListQuery,
  type TransferStudentProfileBody,
  type UpdateEnrollmentStatusBody,
  type UpdateStudentProfileBody,
} from './student-profile.schema.js'
import { StudentProfileService } from './student-profile.service.js'

/**
 * 学生档案管理
 *
 * 每个写接口都有独立权限；数据范围统一由 OrganizationScopeService 计算，
 * 查询条件在 Prisma where 中生效，不在内存过滤。
 */
@ApiTags('学生档案')
@ApiBearerAuth('access-token')
@Controller('student-profiles')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class StudentProfileController {
  constructor(
    private readonly service: StudentProfileService,
    private readonly activation: StudentActivationService,
    private readonly scopeService: OrganizationScopeService,
    private readonly organizationService: OrganizationService,
  ) {}

  @Get()
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_READ)
  @ApiOperation({ summary: '分页查询授权范围内的学生档案' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有访问该组织范围学生档案的权限' })
  async list(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(studentProfileListQuerySchema) query: StudentProfileListQuery,
  ) {
    if (query.unassignedOnly === 'true') {
      await this.assertSchoolWideScope(authUser.userId, PermissionCode.STUDENT_PROFILE_READ)
    }

    const classIds = await this.resolveClassIds(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_READ,
      query,
    )

    return this.service.list({
      classIds,
      page: query.page,
      pageSize: query.pageSize,
      keyword: query.keyword,
      studentNo: query.studentNo,
      realName: query.realName,
      classId: query.classId,
      enrollmentStatus: query.enrollmentStatus,
      unassignedOnly: query.unassignedOnly === 'true',
      unboundOnly: query.unboundOnly === 'true',
    })
  }

  @Get(':id')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_READ)
  @ApiOperation({ summary: '学生档案详情（含账号摘要与分班历史）' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有访问该学生档案的权限' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '学生档案不存在' })
  async findOne(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    const profile = await this.service.findById(params.id)

    await this.assertClassScope(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_READ,
      profile.classId,
    )

    return this.service.findDetail(params.id)
  }

  @Post()
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_CREATE)
  @ApiOperation({ summary: '建立学生档案（可先无账号，等待注册后绑定；可暂不分班）' })
  @ApiSuccessResponse({ status: 201, description: '创建成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({
    status: 400,
    code: 40001,
    message: '请求参数校验失败',
    dataSchema: validationIssuesSchema,
  })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有在该班级创建学生档案的权限' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '学号或绑定用户已存在' })
  async create(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: createStudentProfileSchema }) body: CreateStudentProfileBody,
  ) {
    await this.assertClassScope(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_CREATE,
      body.classId ?? null,
    )

    return this.service.create(
      {
        userId: body.userId,
        studentNo: body.studentNo,
        name: body.name,
        email: body.email,
        bindingCode: body.bindingCode,
        classId: body.classId ?? null,
        enrollmentYear: body.enrollmentYear ?? null,
      },
      authUser.userId,
    )
  }

  @Post('activations/send')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_UPDATE)
  @ApiOperation({ summary: '按授权组织范围批量发送激活码（支持全部未激活、按班级或勾选指定学生）' })
  @ApiSuccessResponse({ description: '发送完成', dataSchema: { type: 'object' } })
  async sendActivations(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: sendActivationSchema }) body: SendActivationBody,
  ) {
    return this.activation.sendBatch(authUser.userId, {
      classIds: body.classIds,
      profileIds: body.profileIds,
    })
  }

  @Post(':id/activations/send')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_UPDATE)
  @ApiOperation({ summary: '向单个未激活学生发送激活码（重新生成并覆盖旧码）' })
  @ApiSuccessResponse({ description: '发送完成', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有该组织范围的激活码发送权限' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '学生档案不存在' })
  async sendActivation(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    return this.activation.sendSingle(authUser.userId, params.id)
  }

  @Patch(':id/email')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_UPDATE)
  @ApiOperation({ summary: '修正未激活学生的档案邮箱（已激活需走账号换绑）' })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  async correctEmail(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: correctEmailSchema }) body: CorrectEmailBody,
  ) {
    return this.activation.correctEmail(params.id, body.email, authUser.userId)
  }

  @Post('bind')
  @ApiOperation({ summary: '已登录用户用学号与一次性激活码关联花名册档案' })
  @ApiSuccessResponse({ description: '绑定成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 400, code: 40001, message: '绑定码不正确或参数校验失败' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '未找到对应的学生档案' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '档案或账号已被绑定' })
  async bind(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: bindStudentProfileSchema }) body: BindStudentProfileBody,
  ) {
    return this.service.bindAccount(
      {
        studentNo: body.studentNo,
        bindingCode: body.bindingCode,
        userId: authUser.userId,
      },
      authUser.userId,
    )
  }

  @Post(':id/binding-code/reset')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_UPDATE)
  @ApiOperation({ summary: '重新生成一次性绑定码（旧码立即失效，明文只返回一次）' })
  @ApiSuccessResponse({ description: '重置成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有修改该学生档案的权限' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '学生档案不存在' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '档案已绑定账号，不能重置' })
  async resetBindingCode(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    const profile = await this.service.findById(params.id)

    await this.assertClassScope(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_UPDATE,
      profile.classId,
    )

    return this.service.regenerateBindingCode(params.id, authUser.userId)
  }

  @Patch(':id')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_UPDATE)
  @ApiOperation({ summary: '修改学号与入学年份（班级变更走转班接口）' })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有修改该学生档案的权限' })
  async update(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateStudentProfileSchema }) body: UpdateStudentProfileBody,
  ) {
    const profile = await this.service.findById(params.id)

    await this.assertClassScope(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_UPDATE,
      profile.classId,
    )

    return this.service.updateBasic(params.id, body, authUser.userId)
  }

  @Post(':id/transfer')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_TRANSFER)
  @ApiOperation({
    summary: '学生首次分班或转班',
    description: '目标班级必须在操作者范围内；事务内锁档案与班级，写变更历史并重算协管资格。',
  })
  @ApiSuccessResponse({ description: '操作成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 400, code: 40001, message: '目标班级不合法或原班级与目标班级相同' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有在原班级或目标班级操作的权限' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '学生班级已被其他操作修改' })
  async transfer(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: transferStudentProfileSchema }) body: TransferStudentProfileBody,
  ) {
    const profile = await this.service.findById(params.id)

    await this.assertClassScope(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_TRANSFER,
      profile.classId,
    )

    await this.scopeService.assertOrgUnitAccess(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_TRANSFER,
      body.targetClassId,
    )

    return this.service.changeClass(
      params.id,
      body.targetClassId,
      body.reason,
      authUser.userId,
      profile.classId,
    )
  }

  @Patch(':id/status')
  @RequirePermissions(PermissionCode.STUDENT_PROFILE_STATUS_UPDATE)
  @ApiOperation({ summary: '修改学籍状态（休学/毕业/退学/恢复）' })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有修改该学生学籍状态的权限' })
  async updateStatus(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateEnrollmentStatusSchema }) body: UpdateEnrollmentStatusBody,
  ) {
    const profile = await this.service.findById(params.id)

    await this.assertClassScope(
      authUser.userId,
      PermissionCode.STUDENT_PROFILE_STATUS_UPDATE,
      profile.classId,
    )

    return this.service.updateEnrollmentStatus(params.id, body.enrollmentStatus, authUser.userId)
  }

  /** 查询参数只能在授权范围内收窄；不返回空范围时的全量数据 */
  private async resolveClassIds(
    actorId: string,
    permissionCode: PermissionCode,
    query: StudentProfileListQuery,
  ): Promise<string[]> {
    const scope = await this.scopeService.resolve(actorId, permissionCode)

    if (scope.kind !== 'SUBTREE') {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有可用的学生档案管理组织范围',
      })
    }

    const allowed = new Set(scope.orgUnitIds)

    if (query.classId) {
      await this.scopeService.assertOrgUnitAccess(actorId, permissionCode, query.classId)

      if (!allowed.has(query.classId)) {
        throw new ForbiddenException({ code: 40300, data: null, message: '目标班级不在授权范围内' })
      }

      return [query.classId]
    }

    if (query.orgUnitId) {
      await this.scopeService.assertOrgUnitAccess(actorId, permissionCode, query.orgUnitId)

      const subtree = await this.organizationService.getSubtreeIds(query.orgUnitId)
      const narrowed = subtree.filter((id) => allowed.has(id))

      if (narrowed.length === 0) {
        throw new ForbiddenException({ code: 40300, data: null, message: '目标组织不在授权范围内' })
      }

      return narrowed
    }

    return [...allowed]
  }

  /**
   * 未分班学生不属于任何班级，无法用班级范围裁剪。
   *
   * 因此只允许授权范围覆盖整个学校的账号查询，
   * 否则院系/专业管理员会看到全校未分班名单。
   */
  private async assertSchoolWideScope(
    actorId: string,
    permissionCode: PermissionCode,
  ): Promise<void> {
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
      message: '只有全校范围的管理员可以查看未分班学生',
    })
  }

  /**
   * 学生尚未分班时无法按班级校验范围，
   * 此时退化为「必须拥有该权限下的任意可管理范围」，避免无权限者操作未分班学生。
   */
  private async assertClassScope(
    actorId: string,
    permissionCode: PermissionCode,
    classId: string | null,
  ): Promise<void> {
    if (classId) {
      await this.scopeService.assertOrgUnitAccess(actorId, permissionCode, classId)
      return
    }

    const scope = await this.scopeService.resolve(actorId, permissionCode)

    if (scope.kind === 'NONE') {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有可用的学生档案管理组织范围',
      })
    }
  }
}
