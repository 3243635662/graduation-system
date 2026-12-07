import { Module, forwardRef } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module.js'
import { AuthModule } from '../../auth/auth.module.js'
import { MenusModule } from '../../menus/menus.module.js'
import { AuthorizationModule } from '../authorization/authorization.module.js'
import { OrganizationDisableCheckService } from './organization-disable-check.service.js'
import { OrganizationController } from './organization.controller.js'
import { OrganizationService } from './organization.service.js'

/**
 * 组织架构模块
 *
 * 与 AuthorizationModule 互相引用：本模块的接口需要权限守卫，
 * 授权内核又需要组织服务来解析子树范围，因此使用 forwardRef 解开循环。
 * AuditModule 只依赖 PrismaService，不引入新的循环。
 */
@Module({
  imports: [
    AuthModule,
    AuditModule,
    forwardRef(() => AuthorizationModule),
    forwardRef(() => MenusModule),
  ],
  controllers: [OrganizationController],
  providers: [OrganizationService, OrganizationDisableCheckService],
  exports: [OrganizationService],
})
export class OrganizationModule {}
