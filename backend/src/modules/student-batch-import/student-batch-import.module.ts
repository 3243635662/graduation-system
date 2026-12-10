import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { BatchesModule } from '../batches/batches.module.js'
import { FilesModule } from '../files/files.module.js'
import { ImportsModule } from '../imports/imports.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import {
  BatchStudentImportController,
  StudentBatchImportJobController,
} from './student-batch-import.controller.js'
import { StudentBatchImportService } from './student-batch-import.service.js'

/**
 * 批次学生名单导入模块。
 *
 * 文件读写全部经由 FilesService 与 StorageProvider 抽象；
 * 本模块不直接调用七牛 SDK 或本地文件系统。
 */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    AuthorizationModule,
    BatchesModule,
    FilesModule,
    ImportsModule,
  ],
  controllers: [BatchStudentImportController, StudentBatchImportJobController],
  providers: [StudentBatchImportService],
  exports: [StudentBatchImportService],
})
export class StudentBatchImportModule {}
