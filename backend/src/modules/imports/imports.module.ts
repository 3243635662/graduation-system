import { Module } from '@nestjs/common'

import { PrismaModule } from '../../prisma/prisma.module.js'
import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { ProfilesModule } from '../profiles/profiles.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { PersonnelRosterHandler } from './handlers/personnel-roster.handler.js'
import { StudentRosterHandler } from './handlers/student-roster.handler.js'
import { SupervisionAssignmentHandler } from './handlers/supervision-assignment.handler.js'
import { ImportCenterController } from './import-center.controller.js'
import { ImportCenterService } from './import-center.service.js'
import type { ImportHandler } from './import-handler.js'
import { ImportJobService } from './import-job.service.js'

/**
 * 统一导入中心模块。
 *
 * ImportJobService 提供通用任务/行持久化与状态流转；
 * ImportCenterService 负责编排；具体业务写入由各 ImportHandler 调用对应业务 Service。
 */
@Module({
  imports: [PrismaModule, AuditModule, AuthModule, AuthorizationModule, ProfilesModule],
  controllers: [ImportCenterController],
  providers: [
    ImportJobService,
    ImportCenterService,
    PersonnelRosterHandler,
    StudentRosterHandler,
    SupervisionAssignmentHandler,
    {
      provide: 'IMPORT_HANDLERS',
      useFactory: (
        personnel: PersonnelRosterHandler,
        students: StudentRosterHandler,
        supervision: SupervisionAssignmentHandler,
      ): ImportHandler[] => [personnel, students, supervision],
      inject: [PersonnelRosterHandler, StudentRosterHandler, SupervisionAssignmentHandler],
    },
  ],
  exports: [ImportJobService, ImportCenterService],
})
export class ImportsModule {}
