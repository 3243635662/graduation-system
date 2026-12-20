import { PermissionCode } from '@graduation/shared'
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  InternalServerErrorException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Request } from 'express'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { paginationSchema } from '../../common/schemas/pagination.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { EmailCodeService } from '../auth/email-code/email-code.service.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { getClientIp } from '../auth/utils/client-ip.util.js'
import { CaptchaSettingsService } from '../captcha/captcha-settings.service.js'
import { CAPTCHA_ERROR_CODE, CaptchaService } from '../captcha/captcha.service.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { OrganizationService } from '../rbac/organizations/organization.service.js'
import {
  purgeBatchSchema,
  sendPurgeCodeSchema,
  type PurgeBatchBody,
  type SendPurgeCodeBody,
} from './graduation-batch.schema.js'
import { GraduationBatchService } from './graduation-batch.service.js'

/** 超级管理员邮箱只从服务端环境变量读取，绝不接受前端传入 */
function requireSuperAdminEmail(): string {
  const email = process.env['SUPER_ADMIN_EMAIL']?.trim()

  if (!email) {
    throw new InternalServerErrorException({
      code: 50000,
      data: null,
      message: '未配置超级管理员邮箱，无法执行永久删除',
    })
  }

  return email
}

/**
 * 毕业批次回收站。
 *
 * - 列表只展示 30 天内的软删除批次，访问时顺带清理到期记录；
 * - 恢复需要删除权限；
 * - 永久删除额外要求超级管理员邮箱验证码（发到 SUPER_ADMIN_EMAIL）。
 */
@ApiTags('毕业批次回收站')
@ApiBearerAuth('access-token')
@Controller('graduation-batch-recycle-bin')
@UseGuards(AccessTokenGuard, PermissionsGuard)
@RequirePermissions(PermissionCode.GRADUATION_BATCH_DELETE)
export class GraduationBatchRecycleBinController {
  constructor(
    private readonly service: GraduationBatchService,
    private readonly scopeService: OrganizationScopeService,
    private readonly organizationService: OrganizationService,
    private readonly emailCodeService: EmailCodeService,
    private readonly captchaService: CaptchaService,
    private readonly captchaSettings: CaptchaSettingsService,
  ) {}

  @Get()
  @ApiOperation({ summary: '回收站列表（最多保留 30 天）' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async list(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(paginationSchema) query: { page: number; pageSize: number },
  ) {
    await this.assertSchoolWide(authUser.userId)
    await this.service.purgeExpired()

    return this.service.listRecycled(query)
  }

  @Post(':id/restore')
  @HttpCode(200)
  @ApiOperation({ summary: '从回收站恢复批次' })
  @ApiSuccessResponse({ description: '恢复成功', dataSchema: { type: 'object' } })
  async restore(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    await this.assertSchoolWide(authUser.userId)

    return this.service.restore(params.id, authUser.userId)
  }

  @Post(':id/purge-code')
  @HttpCode(200)
  @ApiOperation({ summary: '发送永久删除确认码到超级管理员邮箱' })
  @ApiSuccessResponse({ description: '发送成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({
    status: 400,
    code: CAPTCHA_ERROR_CODE.INVALID,
    message: '人机验证未通过，请重新验证',
  })
  @ApiErrorResponse({ status: 429, code: 42900, message: '验证码发送过于频繁' })
  @ApiErrorResponse({
    status: 503,
    code: CAPTCHA_ERROR_CODE.UNAVAILABLE,
    message: '人机验证服务暂时不可用，请稍后再试',
  })
  async sendPurgeCode(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: sendPurgeCodeSchema }) body: SendPurgeCodeBody,
    @Req() req: Request,
  ) {
    await this.assertSchoolWide(authUser.userId)
    if (await this.captchaSettings.isEnabled()) {
      await this.captchaService.verifyTicket(body.hvTicket)
    }

    const email = requireSuperAdminEmail()

    return this.emailCodeService.requestBatchPurgeCode({
      email,
      ip: getClientIp(req),
    })
  }

  @Post(':id/purge')
  @HttpCode(200)
  @ApiOperation({ summary: '永久删除回收站中的批次（需超级管理员邮箱验证码）' })
  @ApiSuccessResponse({ description: '永久删除成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 400, code: 40011, message: '邮箱验证码不正确' })
  async purge(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: purgeBatchSchema }) body: PurgeBatchBody,
  ) {
    await this.assertSchoolWide(authUser.userId)

    const email = requireSuperAdminEmail()

    await this.emailCodeService.verifyAndConsumeBatchPurgeCode({
      email,
      code: body.emailCode,
    })
    await this.service.purge(params.id, authUser.userId)

    return { id: params.id, purged: true }
  }

  private async assertSchoolWide(actorId: string): Promise<void> {
    const scope = await this.scopeService.resolve(actorId, PermissionCode.GRADUATION_BATCH_DELETE)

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
      message: '只有全校范围管理员可以管理批次回收站',
    })
  }
}
