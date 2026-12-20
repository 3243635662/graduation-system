import { Module } from '@nestjs/common'

import { PrismaModule } from '../../prisma/prisma.module.js'
import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { CaptchaModule } from '../captcha/captcha.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { StorageModule } from '../storage/storage.module.js'
import { SettingsController } from './settings.controller.js'
import { SettingsService } from './settings.service.js'

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthModule,
    AuthorizationModule,
    CaptchaModule,
    StorageModule,
  ],
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
