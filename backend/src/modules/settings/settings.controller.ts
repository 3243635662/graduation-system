import {
  PermissionCode,
  type StorageSettingsDto,
  type UpdateStorageSettingsInput,
} from '@graduation/shared'
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { z } from 'zod'

import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { SettingsService } from './settings.service.js'

const updateStorageSettingsSchema = z.object({
  provider: z.enum(['LOCAL', 'QINIU_S3']),
})

@ApiTags('系统设置')
@ApiBearerAuth('access-token')
@Controller('settings')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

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
}
