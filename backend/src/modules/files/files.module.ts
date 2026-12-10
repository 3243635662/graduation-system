import { Module } from '@nestjs/common'

import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js'
import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { StorageModule } from '../storage/storage.module.js'
import { FilesController } from './files.controller.js'
import { FilesService } from './files.service.js'
import { UploadStagingService } from './upload-staging/upload-staging.service.js'

/**
 * 文件管理模块。
 *
 * - 依赖 StorageModule 的 Provider 选择能力，不直接依赖 LocalStorageProvider；
 * - 读取与删除授权由业务模块负责，FilesService 只提供受控能力；
 * - Phase 2 只接入 LOCAL Provider。
 */
@Module({
  imports: [StorageModule, AuditModule, AuthModule, AuthorizationModule],
  controllers: [FilesController],
  providers: [FilesService, UploadStagingService, RateLimitGuard],
  exports: [FilesService],
})
export class FilesModule {}
