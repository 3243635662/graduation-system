import { PermissionCode } from '@graduation/shared'
import { Body, Controller, Get, Param, Patch, Req, Res, UseGuards } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger'
import type { SchemaObject } from '@nestjs/swagger'
import type { Request, Response } from 'express'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { validationIssuesSchema } from '../../common/openapi/validation-issues.schema.js'
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator.js'
import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { AvatarStorageService } from './avatar-storage.service.js'
import { streamMultipartAvatar } from './streaming/multipart-avatar.stream.js'
import {
  updateMyProfileSchema,
  updateUserAccountSchema,
  userListQuerySchema,
  type UpdateMyProfileBody,
  type UpdateUserAccountBody,
  type UserListQuery,
} from './users.schema.js'
import { UsersService } from './users.service.js'

const roleSummarySchema: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    code: { type: 'string', example: 'CLASS_COORDINATOR' },
    name: { type: 'string', example: '班级事务协管员' },
    scopeOrgUnitId: { type: 'string', format: 'uuid', nullable: true },
    scopeOrgUnitName: { type: 'string', nullable: true },
    scopeOrgUnitType: { type: 'string', nullable: true },
    validFrom: { type: 'string', format: 'date-time' },
    validUntil: { type: 'string', format: 'date-time', nullable: true },
    isEffective: { type: 'boolean' },
  },
}

const userItemSchema: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    realName: { type: 'string', description: '真实姓名（User.realName）' },
    email: { type: 'string', format: 'email' },
    status: { type: 'string', enum: ['ACTIVE', 'DISABLED', 'LOCKED'] },
    lastLoginAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    roles: { type: 'array', items: roleSummarySchema },
    studentProfile: {
      type: 'object',
      nullable: true,
      description: '学生档案摘要；未分班（classId 为空）的学生不返回该字段',
      properties: {
        id: { type: 'string', format: 'uuid' },
        studentNo: { type: 'string' },
        name: { type: 'string', description: '取 User.realName' },
        classId: { type: 'string', format: 'uuid', nullable: true },
        className: { type: 'string', nullable: true },
        enrollmentStatus: { type: 'string' },
      },
    },
    teacherProfile: {
      type: 'object',
      nullable: true,
      description: '教师档案摘要；所属组织取工作人员档案的正式组织归属',
      properties: {
        id: { type: 'string', format: 'uuid' },
        teacherNo: { type: 'string' },
        realName: { type: 'string', description: '取 personnelProfile.user.realName' },
        organizationId: { type: 'string', format: 'uuid' },
        organizationName: { type: 'string' },
        organizationType: { type: 'string', enum: ['SCHOOL', 'DEPARTMENT', 'MAJOR', 'CLASS'] },
        status: { type: 'string', enum: ['ACTIVE', 'ON_LEAVE', 'LEFT'] },
      },
    },
  },
}

/**
 * 用户账号查询
 *
 * 只有 user:read 权限 + 组织范围同时满足时才返回账号；
 * 学生/教师档案与角色摘要均独立授权，不会因账号可见而全部暴露。
 */
@ApiTags('用户管理')
@ApiBearerAuth('access-token')
@Controller('users')
@UseGuards(AccessTokenGuard, PermissionsGuard)
@RequirePermissions(PermissionCode.USER_READ)
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly avatarStorageService: AvatarStorageService,
  ) {}

  @Get()
  @ApiOperation({
    summary: '分页查询授权范围内的用户账号',
    description:
      '账号可见性由学生档案班级、工作人员档案正式组织归属、有效管理角色、有效辅导员分配共同决定；' +
      '查询参数只能收窄范围。',
  })
  @ApiPaginatedSuccessResponse({
    description: '查询成功',
    itemSchema: userItemSchema,
  })
  @ApiErrorResponse({
    status: 400,
    code: 40001,
    message: '请求参数校验失败',
    dataSchema: validationIssuesSchema,
  })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有访问该组织范围用户的权限' })
  list(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(userListQuerySchema) query: UserListQuery,
  ) {
    return this.usersService.list(authUser.userId, query)
  }

  /**
   * 修改本人公共资料。
   *
   * 方法级 @RequirePermissions() 覆盖类级的 USER_READ，
   * 使任何已登录账号（含学生、教师）都能维护自己的真名/手机号/头像。
   */
  @Patch('me/profile')
  @RequirePermissions()
  @ApiOperation({
    summary: '修改本人公共资料',
    description:
      '只允许真名与手机号；头像请通过上传图片接口修改，学号、工号、班级与组织归属必须走各自档案接口。',
  })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({
    status: 400,
    code: 40001,
    message: '请求参数校验失败',
    dataSchema: validationIssuesSchema,
  })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '手机号已被其他账号使用' })
  updateMyProfile(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: updateMyProfileSchema }) body: UpdateMyProfileBody,
  ) {
    return this.usersService.updateMyProfile(authUser.userId, body)
  }

  /**
   * 流式上传个人头像至第三方图床并更新当前用户 avatarUrl。
   */
  @Patch('me/avatar')
  @RequirePermissions()
  @UseGuards(RateLimitGuard)
  @RateLimit({
    windowMs: 60_000,
    limit: 10,
    message: '头像上传过于频繁，请稍后再试',
    keyBy: (req) =>
      `avatar:${(req as Request & { user?: AuthUserContext }).user?.userId ?? req.ip ?? 'unknown'}`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: {
        image: {
          type: 'string',
          format: 'binary',
          description: '头像图片（JPEG/PNG/WebP，最大 2MB）',
        },
      },
    },
  })
  @ApiOperation({
    summary: '流式上传个人头像',
    description:
      '接收 multipart/form-data 图片流，校验 Magic Bytes 后流式转发至 img.scdn.io 并更新本人头像。',
  })
  @ApiSuccessResponse({ description: '上传成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 400, code: 40001, message: '请求参数校验失败' })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 413, code: 41300, message: '头像文件大小不能超过 2MB' })
  @ApiErrorResponse({
    status: 415,
    code: 41500,
    message: '仅支持 JPEG、PNG 或 WebP 格式的图片文件',
  })
  @ApiErrorResponse({ status: 429, code: 42900, message: '头像上传过于频繁，请稍后再试' })
  @ApiErrorResponse({ status: 503, code: 50300, message: '图床服务暂时不可用，请稍后重试' })
  async uploadMyAvatar(
    @CurrentUser() authUser: AuthUserContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const uploaded = await streamMultipartAvatar({
      req,
      res,
      onValidatedStream: ({ stream, format, filename, signal }) =>
        this.avatarStorageService.uploadStream({
          stream,
          filename,
          mimeType: format.mimeType,
          signal,
        }),
    })

    return this.usersService.updateMyAvatar(authUser.userId, uploaded.url)
  }

  @Patch(':id')
  @RequirePermissions(PermissionCode.USER_UPDATE)
  @ApiOperation({
    summary: '修改账号状态与公共资料',
    description: '不包含学号、工号、班级归属、正式组织归属与头像；这些必须通过对应接口变更。',
  })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '该用户不在当前访问范围内' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '手机号已被其他账号使用' })
  updateAccount(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateUserAccountSchema }) body: UpdateUserAccountBody,
  ) {
    return this.usersService.updateAccount(authUser.userId, params.id, body)
  }

  @Get(':id')
  @ApiOperation({ summary: '查询授权范围内的用户详情' })
  @ApiParam({
    name: 'id',
    description: '用户 ID（UUID）',
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: userItemSchema })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '该用户不在当前访问范围内' })
  findOne(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    return this.usersService.findOne(authUser.userId, params.id)
  }
}
