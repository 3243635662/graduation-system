import { Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { DashboardController } from './dashboard.controller.js'
import { DashboardService } from './dashboard.service.js'

/** 工作台只读模块：复用全局 PrismaModule 与授权内核 */
@Module({
  imports: [AuthModule, AuthorizationModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
