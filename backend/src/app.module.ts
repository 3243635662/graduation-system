import { Module } from '@nestjs/common'

import { RedisModule } from './common/redis/redis.module.js'
import { AuditLogModule } from './modules/audit/audit-log.module.js'
import { AuditModule } from './modules/audit/audit.module.js'
import { AuthModule } from './modules/auth/auth.module.js'
import { BatchesModule } from './modules/batches/batches.module.js'
import { DashboardModule } from './modules/dashboard/dashboard.module.js'
import { FilesModule } from './modules/files/files.module.js'
import { ImportsModule } from './modules/imports/imports.module.js'
import { MenusModule } from './modules/menus/menus.module.js'
import { ProfilesModule } from './modules/profiles/profiles.module.js'
import { RoleAssignmentsModule } from './modules/rbac/assignments/role-assignments.module.js'
import { OrganizationModule } from './modules/rbac/organizations/organization.module.js'
import { RolesModule } from './modules/rbac/roles/roles.module.js'
import { SelectionModule } from './modules/selection/selection.module.js'
import { SettingsModule } from './modules/settings/settings.module.js'
import { StorageModule } from './modules/storage/storage.module.js'
import { StudentBatchImportModule } from './modules/student-batch-import/student-batch-import.module.js'
import { TopicsModule } from './modules/topics/topics.module.js'
import { UsersModule } from './modules/users/users.module.js'
import { PrismaModule } from './prisma/prisma.module.js'

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    AuditModule,
    AuditLogModule,
    RolesModule,
    OrganizationModule,
    RoleAssignmentsModule,
    ProfilesModule,
    UsersModule,
    AuthModule,
    MenusModule,
    StorageModule,
    SettingsModule,
    FilesModule,
    ImportsModule,
    BatchesModule,
    StudentBatchImportModule,
    DashboardModule,
    TopicsModule,
    SelectionModule,
  ],
})
export class AppModule {}
