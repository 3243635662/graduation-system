import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { EmailCodeModule } from '../auth/email-code/email-code.module.js'
import { CaptchaModule } from '../captcha/captcha.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { OrganizationModule } from '../rbac/organizations/organization.module.js'
import { GraduationBatchRecycleBinController } from './graduation-batch-recycle-bin.controller.js'
import { GraduationBatchController } from './graduation-batch.controller.js'
import { GraduationBatchService } from './graduation-batch.service.js'

/**
 * 毕业批次模块。
 *
 * 只提供批次本身与批次学生名单读取；名单写入由导入模块负责。
 */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    AuthorizationModule,
    CaptchaModule,
    EmailCodeModule,
    OrganizationModule,
  ],
  controllers: [GraduationBatchController, GraduationBatchRecycleBinController],
  providers: [GraduationBatchService],
  exports: [GraduationBatchService],
})
export class BatchesModule {}
