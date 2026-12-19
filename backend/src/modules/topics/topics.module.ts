import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { TopicsController } from './topics.controller.js'
import { TopicsService } from './topics.service.js'

/** 毕业设计课题申报与审核模块 */
@Module({
  imports: [AuditModule, AuthModule, AuthorizationModule],
  controllers: [TopicsController],
  providers: [TopicsService],
  exports: [TopicsService],
})
export class TopicsModule {}
