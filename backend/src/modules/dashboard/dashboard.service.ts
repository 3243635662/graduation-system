import { PermissionCode } from '@graduation/shared'
import { Injectable } from '@nestjs/common'

import type { Prisma } from '../../../generated/prisma/client.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import {
  OrganizationScopeService,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import type { DashboardSummaryQuery } from './dashboard.schema.js'
import type {
  DashboardAuditLogItem,
  DashboardFileProviderStat,
  DashboardImportJobItem,
  DashboardStatusCount,
  DashboardSummary,
  DashboardTrendPoint,
} from './dashboard.types.js'

const BATCH_STATUSES = ['DRAFT', 'UPCOMING', 'ACTIVE', 'COMPLETED', 'ARCHIVED'] as const
const IMPORT_ROW_STATUSES = ['VALID', 'EXISTING', 'INVALID'] as const
const FILE_PROVIDERS = ['LOCAL', 'QINIU_S3'] as const
const RECENT_LIMIT = 5

/**
 * 工作台汇总（只读）
 *
 * 失败关闭原则：所有统计都按当前用户的组织范围计算。
 * - GLOBAL：不加组织条件；
 * - SUBTREE：只统计范围内组织/本人创建的数据；
 * - NONE：只统计本人相关记录，绝不返回全量。
 *
 * 没有专用「工作台权限码」，因此不新增权限；每项数据复用已有权限码解析范围，
 * 解析不到时退回本人数据（而不是 403，避免教师/学生的工作台直接不可用）。
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  async summary(userId: string, query: DashboardSummaryQuery): Promise<DashboardSummary> {
    const [
      userScope,
      studentScope,
      personnelScope,
      batchScope,
      importScope,
      auditScope,
      fileScope,
    ] = await Promise.all([
      this.resolveScope(userId, PermissionCode.USER_READ),
      this.resolveScope(userId, PermissionCode.STUDENT_PROFILE_READ),
      this.resolveScope(userId, PermissionCode.PERSONNEL_PROFILE_READ),
      this.resolveScope(userId, PermissionCode.GRADUATION_BATCH_READ),
      this.resolveScope(
        userId,
        PermissionCode.GRADUATION_BATCH_STUDENT_READ,
        PermissionCode.USER_READ,
      ),
      this.resolveScope(userId, PermissionCode.AUDIT_LOG_READ, PermissionCode.USER_READ),
      this.resolveScope(userId, PermissionCode.SYSTEM_FILE_READ, PermissionCode.USER_READ),
    ])

    const userWhere = this.userWhere(userId, userScope)
    const studentWhere = this.studentWhere(userId, studentScope)
    const personnelWhere = this.personnelWhere(userId, personnelScope)
    const batchWhere = this.batchWhere(userId, batchScope)
    const importWhere = this.importWhere(userId, importScope)
    const auditWhere = this.auditWhere(userId, auditScope)
    const fileWhere = this.fileWhere(userId, fileScope)

    const [
      users,
      activeUsers,
      students,
      personnel,
      batches,
      importRows,
      files,
      importTrend,
      recentAuditLogs,
      recentImportJobs,
    ] = await Promise.all([
      this.prisma.user.count({ where: userWhere }),
      this.prisma.user.count({ where: { ...userWhere, status: 'ACTIVE' } }),
      this.prisma.studentProfile.count({ where: studentWhere }),
      this.prisma.personnelProfile.count({ where: personnelWhere }),
      this.statusCounts(BATCH_STATUSES, (status) =>
        this.prisma.graduationBatch.count({ where: { ...batchWhere, status } }),
      ),
      this.statusCounts(IMPORT_ROW_STATUSES, (status) =>
        this.prisma.importRow.count({
          where: Object.keys(importWhere).length === 0 ? { status } : { job: importWhere, status },
        }),
      ),
      this.fileStats(fileWhere),
      this.trend(importWhere, query.days),
      this.recentAuditLogs(auditWhere),
      this.recentImportJobs(importWhere),
    ])

    return {
      users: { total: users, active: activeUsers },
      students,
      personnel,
      batches,
      importTrend,
      importRows,
      files,
      recentAuditLogs,
      recentImportJobs,
    }
  }

  /** 首选权限无范围时，尝试回退权限；仍无范围则由调用方按本人数据收窄 */
  private async resolveScope(
    userId: string,
    permission: PermissionCode,
    fallback?: PermissionCode,
  ): Promise<OrganizationScope> {
    const scope = await this.scopeService.resolve(userId, permission)

    if (scope.kind !== 'NONE' || !fallback) return scope

    return this.scopeService.resolve(userId, fallback)
  }

  private userWhere(userId: string, scope: OrganizationScope): Prisma.UserWhereInput {
    const base: Prisma.UserWhereInput = { deletedAt: null }

    if (scope.kind === 'ALL') return base
    if (scope.kind === 'SUBTREE') {
      return {
        AND: [
          base,
          {
            OR: [
              { id: userId },
              { personnelProfile: { primaryOrganizationUnitId: { in: scope.orgUnitIds } } },
              { studentProfile: { classId: { in: scope.orgUnitIds } } },
            ],
          },
        ],
      }
    }

    return { ...base, id: userId }
  }

  private studentWhere(userId: string, scope: OrganizationScope): Prisma.StudentProfileWhereInput {
    if (scope.kind === 'ALL') return {}
    if (scope.kind === 'SUBTREE') {
      return {
        OR: [{ userId }, { classId: { in: scope.orgUnitIds } }, { createdById: userId }],
      }
    }

    return { userId }
  }

  private personnelWhere(
    userId: string,
    scope: OrganizationScope,
  ): Prisma.PersonnelProfileWhereInput {
    if (scope.kind === 'ALL') return {}
    if (scope.kind === 'SUBTREE') {
      return {
        OR: [
          { userId },
          { primaryOrganizationUnitId: { in: scope.orgUnitIds } },
          { createdById: userId },
        ],
      }
    }

    return { userId }
  }

  private batchWhere(userId: string, scope: OrganizationScope): Prisma.GraduationBatchWhereInput {
    const base: Prisma.GraduationBatchWhereInput = { deletedAt: null }

    if (scope.kind === 'ALL') return base
    if (scope.kind === 'SUBTREE') {
      return {
        AND: [
          base,
          {
            OR: [
              { createdById: userId },
              { students: { some: { studentProfile: { classId: { in: scope.orgUnitIds } } } } },
            ],
          },
        ],
      }
    }

    return { ...base, createdById: userId }
  }

  private importWhere(userId: string, scope: OrganizationScope): Prisma.ImportJobWhereInput {
    if (scope.kind === 'ALL') return {}
    if (scope.kind === 'SUBTREE') {
      return {
        OR: [
          { createdById: userId },
          {
            createdBy: {
              personnelProfile: { primaryOrganizationUnitId: { in: scope.orgUnitIds } },
            },
          },
          {
            batch: {
              students: { some: { studentProfile: { classId: { in: scope.orgUnitIds } } } },
            },
          },
        ],
      }
    }

    return { createdById: userId }
  }

  private auditWhere(userId: string, scope: OrganizationScope): Prisma.AuditLogWhereInput {
    if (scope.kind === 'ALL') return {}
    if (scope.kind === 'SUBTREE') {
      return {
        OR: [{ scopeOrgUnitId: { in: scope.orgUnitIds } }, { actorUserId: userId }],
      }
    }

    return { actorUserId: userId }
  }

  private fileWhere(userId: string, scope: OrganizationScope): Prisma.FileObjectWhereInput {
    const base: Prisma.FileObjectWhereInput = { status: { not: 'DELETED' } }

    if (scope.kind === 'ALL') return base
    if (scope.kind === 'SUBTREE') {
      return {
        AND: [
          base,
          {
            OR: [
              { uploadedById: userId },
              {
                uploadedBy: {
                  personnelProfile: { primaryOrganizationUnitId: { in: scope.orgUnitIds } },
                },
              },
            ],
          },
        ],
      }
    }

    return { ...base, uploadedById: userId }
  }

  private async statusCounts<T extends string>(
    statuses: readonly T[],
    count: (status: T) => Promise<number>,
  ): Promise<DashboardStatusCount[]> {
    const counts = await Promise.all(statuses.map((status) => count(status)))

    return statuses.map((status, index) => ({ status, count: counts[index] ?? 0 }))
  }

  private async fileStats(
    where: Prisma.FileObjectWhereInput,
  ): Promise<DashboardFileProviderStat[]> {
    const rows = await this.prisma.fileObject.findMany({
      where,
      select: { provider: true, sizeBytes: true },
    })

    return FILE_PROVIDERS.map((provider) => {
      const matched = rows.filter((row) => row.provider === provider)
      const bytes = matched.reduce((sum, row) => sum + BigInt(row.sizeBytes), 0n)

      return { provider, count: matched.length, bytes: bytes.toString() }
    })
  }

  private async trend(
    importWhere: Prisma.ImportJobWhereInput,
    days: number,
  ): Promise<DashboardTrendPoint[]> {
    const start = new Date()
    start.setUTCHours(0, 0, 0, 0)
    start.setUTCDate(start.getUTCDate() - (days - 1))

    const end = new Date(start)
    end.setUTCDate(start.getUTCDate() + days)

    const jobs = await this.prisma.importJob.findMany({
      where: { ...importWhere, createdAt: { gte: start, lt: end } },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
    })

    const buckets = new Map<string, number>()

    for (let offset = 0; offset < days; offset += 1) {
      const day = new Date(start)
      day.setUTCDate(start.getUTCDate() + offset)
      buckets.set(day.toISOString().slice(0, 10), 0)
    }

    for (const job of jobs) {
      const key = job.createdAt.toISOString().slice(0, 10)

      if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1)
    }

    return [...buckets].map(([date, count]) => ({ date, count }))
  }

  private async recentAuditLogs(
    where: Prisma.AuditLogWhereInput,
  ): Promise<DashboardAuditLogItem[]> {
    const rows = await this.prisma.auditLog.findMany({
      where,
      select: {
        id: true,
        action: true,
        targetType: true,
        result: true,
        actorType: true,
        actorLabel: true,
        createdAt: true,
        actor: { select: { realName: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECENT_LIMIT,
    })

    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      targetType: row.targetType,
      result: row.result,
      actorName:
        row.actor?.realName ??
        row.actorLabel ??
        (row.actorType === 'SYSTEM' ? '系统任务' : '未知用户'),
      createdAt: row.createdAt,
    }))
  }

  private async recentImportJobs(
    where: Prisma.ImportJobWhereInput,
  ): Promise<DashboardImportJobItem[]> {
    const rows = await this.prisma.importJob.findMany({
      where,
      select: {
        id: true,
        type: true,
        status: true,
        fileName: true,
        totalRows: true,
        insertedRows: true,
        invalidRows: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECENT_LIMIT,
    })

    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      fileName: row.fileName,
      totalRows: row.totalRows,
      insertedRows: row.insertedRows,
      invalidRows: row.invalidRows,
      createdAt: row.createdAt,
    }))
  }
}
