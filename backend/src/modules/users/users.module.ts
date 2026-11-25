import { Module } from '@nestjs/common'

import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js'
import { AuthModule } from '../auth/auth.module.js'
import { ProfilesModule } from '../profiles/profiles.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { OrganizationModule } from '../rbac/organizations/organization.module.js'
import { AvatarStorageService } from './avatar-storage.service.js'
import { UpstreamUploadLimiter } from './streaming/upstream-upload-limiter.js'
import { UsersController } from './users.controller.js'
import { UsersService } from './users.service.js'

/**
 * 用户账号模块
 */
@Module({
  imports: [AuthModule, AuthorizationModule, OrganizationModule, ProfilesModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    AvatarStorageService,
    {
      provide: UpstreamUploadLimiter,
      useFactory: () => new UpstreamUploadLimiter(),
    },
    RateLimitGuard,
  ],
  exports: [UsersService],
})
export class UsersModule {}
