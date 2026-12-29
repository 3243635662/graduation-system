import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { ProfilesModule } from '../profiles/profiles.module.js'
import { AuthorizationModule } from '../rbac/authorization/authorization.module.js'
import { SelectionCoordinationController } from './selection-coordination.controller.js'
import { SelectionCoordinationService } from './selection-coordination.service.js'
import { SelectionMatchController } from './selection-match.controller.js'
import { SelectionMatchService } from './selection-match.service.js'
import { SelectionPublishService } from './selection-publish.service.js'
import { SelectionController } from './selection.controller.js'
import { SelectionService } from './selection.service.js'
import { StudentPreferenceController } from './student-preference.controller.js'
import { StudentPreferenceService } from './student-preference.service.js'
import { TeacherShortlistController } from './teacher-shortlist.controller.js'
import { TeacherShortlistService } from './teacher-shortlist.service.js'

/** 双向选择模块：P1 轮次与参与范围配置 + P2 学生志愿 + P3 教师拟接收 */
@Module({
  imports: [AuditModule, AuthModule, AuthorizationModule, ProfilesModule],
  controllers: [
    SelectionController,
    StudentPreferenceController,
    TeacherShortlistController,
    SelectionMatchController,
    SelectionCoordinationController,
  ],
  providers: [
    SelectionService,
    StudentPreferenceService,
    TeacherShortlistService,
    SelectionMatchService,
    SelectionCoordinationService,
    SelectionPublishService,
  ],
  exports: [
    SelectionService,
    StudentPreferenceService,
    TeacherShortlistService,
    SelectionMatchService,
    SelectionCoordinationService,
    SelectionPublishService,
  ],
})
export class SelectionModule {}
