import { PermissionCode } from '@graduation/shared'
import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { validationIssuesSchema } from '../../common/openapi/validation-issues.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  createStaffAccountSchema,
  type CreateStaffAccountBody,
} from './personnel-profile.schema.js'
import { StaffAccountService } from './staff-account.service.js'

/** 学校统一创建教职工账号，工号作为登录标识 */
@ApiTags('教职工账号')
@ApiBearerAuth('access-token')
@Controller('staff-accounts')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class StaffAccountController {
  constructor(
    private readonly service: StaffAccountService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  @Post()
  @RequirePermissions(PermissionCode.USER_CREATE)
  @ApiOperation({ summary: '学校创建教职工账号（教师授予 TEACHER，其余不推断角色）' })
  @ApiSuccessResponse({
    status: 201,
    description: '创建成功，教职工可通过登记邮箱接收激活码并自行设置密码',
    dataSchema: { type: 'object' },
  })
  @ApiErrorResponse({
    status: 400,
    code: 40001,
    message: '参数校验失败或正式组织归属非法',
    dataSchema: validationIssuesSchema,
  })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有在该组织范围创建账号的权限' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '工号或教师工号已存在' })
  async create(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: createStaffAccountSchema }) body: CreateStaffAccountBody,
  ) {
    await this.scopeService.assertOrgUnitAccess(
      authUser.userId,
      PermissionCode.USER_CREATE,
      body.primaryOrganizationUnitId,
    )

    return this.service.create(
      {
        employeeNo: body.employeeNo,
        name: body.name,
        email: body.email,
        primaryOrganizationUnitId: body.primaryOrganizationUnitId,
        kind: body.kind,
        positionName: body.positionName,
        teacherNo: body.teacherNo,
        title: body.title,
      },
      authUser.userId,
    )
  }
}
