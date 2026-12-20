import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module.js'
import { CaptchaSettingsService } from './captcha-settings.service.js'
import { CaptchaService } from './captcha.service.js'

@Module({
  imports: [AuditModule],
  providers: [CaptchaService, CaptchaSettingsService],
  exports: [CaptchaService, CaptchaSettingsService],
})
export class CaptchaModule {}
