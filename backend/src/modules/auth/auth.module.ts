import { Module } from '@nestjs/common'

import { CaptchaModule } from '../captcha/captcha.module.js'
import { AuthController } from './auth.controller.js'
import { AuthService } from './auth.service.js'
import { EmailChangeService } from './email-change/email-change.service.js'
import { EmailCodeModule } from './email-code/email-code.module.js'
import { AccessTokenGuard } from './guards/access-token.guard.js'
import { OriginGuard } from './guards/origin.guard.js'
import { TokenService } from './services/token.service.js'

@Module({
  imports: [EmailCodeModule, CaptchaModule],
  controllers: [AuthController],
  providers: [AuthService, TokenService, EmailChangeService, AccessTokenGuard, OriginGuard],
  exports: [AuthService, TokenService, EmailChangeService, AccessTokenGuard],
})
export class AuthModule {}
