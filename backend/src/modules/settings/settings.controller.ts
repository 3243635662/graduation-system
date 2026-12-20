import {
  PermissionCode,
  RoleCode,
  type CaptchaSettingsDto,
  type StorageSettingsDto,
  type UpdateCaptchaSettingsInput,
  type UpdateStorageSettingsInput,
} from '@graduation/shared'
import { Body, Controller, ForbiddenException, Get, Patch, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { z } from 'zod'

import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { CaptchaSettingsService } from '../captcha/captcha-settings.service.js'
import { PermissionService } from '../rbac/authorization/permission.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { SettingsService } from './settings.service.js'

const updateStorageSettingsSchema = z.object({
  provider: z.enum(['LOCAL', 'QINIU_S3']),
})

const updateCaptchaSettingsSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict()

@ApiTags('系统设置')
@ApiBearerAuth('access-token')
@Controller('settings')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly captchaSettings: CaptchaSettingsService,
    private readonly permissionService: PermissionService,
  ) {}

  @Get('storage')
  @RequirePermissions(PermissionCode.SYSTEM_SETTING_READ)
  @ApiOperation({ summary: '查看文件存储方式与可用项' })
  async getStorageSettings(): Promise<StorageSettingsDto> {
    return this.settings.getStorageSettings()
  }

  @Patch('storage')
  @RequirePermissions(PermissionCode.SYSTEM_SETTING_UPDATE)
  @ApiOperation({ summary: '切换新上传使用的文件存储方式' })
  async updateStorageSettings(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: updateStorageSettingsSchema }) body: UpdateStorageSettingsInput,
  ): Promise<StorageSettingsDto> {
    return this.settings.updateStorageProvider(body.provider, authUser)
  }

  @Get('captcha')
  @RequirePermissions(PermissionCode.SYSTEM_SETTING_READ)
  @ApiOperation({ summary: '查看行为验证码全局开关（仅学校管理员）' })
  async getCaptchaSettings(@CurrentUser() authUser: AuthUserContext): Promise<CaptchaSettingsDto> {
    await this.assertSchoolAdmin(authUser.userId)

    return this.captchaSettings.getSettings()
  }

  @Patch('captcha')
  @RequirePermissions(PermissionCode.SYSTEM_SETTING_UPDATE)
  @ApiOperation({ summary: '切换行为验证码全局开关（仅学校管理员）' })
  async updateCaptchaSettings(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: updateCaptchaSettingsSchema }) body: UpdateCaptchaSettingsInput,
  ): Promise<CaptchaSettingsDto> {
    await this.assertSchoolAdmin(authUser.userId)

    return this.captchaSettings.updateEnabled(body.enabled, authUser)
  }

  /** 行为验证码开关仅对有效的 SCHOOL_ADMIN 角色开放，其他角色（含平台超管）不可操作 */
  private async assertSchoolAdmin(userId: string): Promise<void> {
    const assignments = await this.permissionService.findEffectiveAssignments(userId)

    if (!assignments.some((assignment) => assignment.roleCode === RoleCode.SCHOOL_ADMIN)) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '仅学校管理员可以查看或修改行为验证码设置',
      })
    }
  }
}
