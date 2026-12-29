import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common'
import argon2 from 'argon2'

import type { GraduationBatchStatus, Prisma } from '../../../generated/prisma/client.js'
import type { GraduationBatchModel } from '../../../generated/prisma/models.js'
import { paginate } from '../../common/utils/pagination.util.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { IMPORTABLE_BATCH_STATUSES } from '../imports/import.constants.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import type {
  CreateGraduationBatchBody,
  GraduationBatchListQuery,
} from './graduation-batch.schema.js'

/** 批次状态只能按固定顺序前进，不允许跳级或回退 */
const ALLOWED_TRANSITIONS: Readonly<
  Record<GraduationBatchStatus, readonly GraduationBatchStatus[]>
> = {
  DRAFT: ['UPCOMING'],
  UPCOMING: ['ACTIVE'],
  ACTIVE: ['COMPLETED'],
  COMPLETED: ['ARCHIVED'],
  ARCHIVED: [],
}

export interface GraduationBatchItem {
  id: string
  code: string
  name: string
  academicYear: number
  status: GraduationBatchStatus
  startAt: string | null
  endAt: string | null
  studentCount: number
  createdAt: string
}

export interface GraduationBatchDetail extends GraduationBatchItem {
  importable: boolean
  activeStudentCount: number
}

/** 回收站中的批次；到期后可被永久清理 */
export interface RecycledBatchItem extends GraduationBatchItem {
  deletedAt: string
  daysLeft: number
}

/** 回收站保留天数 */
export const RECYCLE_BIN_RETENTION_DAYS = 30

export interface BatchStudentItem {
  id: string
  studentProfileId: string
  studentNo: string
  realName: string
  classId: string | null
  className: string | null
  classCode: string | null
  majorName: string | null
  departmentName: string | null
  status: 'ACTIVE' | 'WITHDRAWN' | 'COMPLETED'
  joinedAt: string
}

export interface BatchStudentListParams {
  batchId: string
  page: number
  pageSize: number
  /** 允许的班级范围；null 表示不限制 */
  classIds: string[] | null
  keyword?: string
  studentNo?: string
  realName?: string
  departmentId?: string
  majorId?: string
  classId?: string
}

function isImportable(status: GraduationBatchStatus): boolean {
  return (IMPORTABLE_BATCH_STATUSES as readonly string[]).includes(status)
}

/**
 * 批次本身不挂组织字段：通过 BatchStudent -> StudentProfile.classId 推导可见批次。
 * 该条件直接进入 Prisma where，不允许先全量查询再在内存里过滤。
 */
function batchScopeWhere(scope: OrganizationScope): Prisma.GraduationBatchWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的毕业批次组织范围')

  return {
    students: {
      some: {
        studentProfile: { classId: { in: scope.orgUnitIds } },
      },
    },
  }
}

/** 详情中的学生数也只能统计当前范围内的学生，避免通过计数泄露其它院系数据 */
function batchStudentScopeWhere(scope: OrganizationScope): Prisma.BatchStudentWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的毕业批次组织范围')

  return { studentProfile: { classId: { in: scope.orgUnitIds } } }
}

@Injectable()
export class GraduationBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: GraduationBatchListQuery,
    scope: OrganizationScope,
  ): Promise<{
    list: GraduationBatchItem[]
    total: number
    page: number
    pageSize: number
    pageCount: number
  }> {
    const where: Prisma.GraduationBatchWhereInput = {
      deletedAt: null,
      ...batchScopeWhere(scope),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.keyword === undefined
        ? {}
        : {
            OR: [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }],
          }),
    }

    const result = await paginate(
      query,
      (args) =>
        this.prisma.graduationBatch.findMany({
          where,
          orderBy: [{ academicYear: 'desc' }, { createdAt: 'desc' }],
          include: { _count: { select: { students: true } } },
          ...args,
        }),
      () => this.prisma.graduationBatch.count({ where }),
    )

    return {
      ...result,
      list: result.list.map((row) => this.toItem(row, row._count.students)),
    }
  }

  async create(input: CreateGraduationBatchBody, actorId: string): Promise<GraduationBatchItem> {
    if (input.startAt && input.endAt && new Date(input.startAt) > new Date(input.endAt)) {
      throw new BadRequestException('批次开始时间不能晚于结束时间')
    }

    try {
      const batch = await this.prisma.graduationBatch.create({
        data: {
          code: input.code,
          name: input.name,
          academicYear: input.academicYear,
          startAt:
            input.startAt === null || input.startAt === undefined ? null : new Date(input.startAt),
          endAt: input.endAt === null || input.endAt === undefined ? null : new Date(input.endAt),
          createdById: actorId,
        },
      })

      await this.audit.record({
        actor: { type: 'USER', userId: actorId },
        action: 'graduation.batch.create',
        targetType: 'GRADUATION_BATCH',
        targetId: batch.id,
        after: { code: batch.code, name: batch.name, academicYear: batch.academicYear },
      })

      return this.toItem(batch, 0)
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('批次编码已存在')
      }

      throw error
    }
  }

  async findById(id: string, includeDeleted = false): Promise<GraduationBatchModel> {
    const batch = await this.prisma.graduationBatch.findUnique({ where: { id } })

    if (batch === null || (!includeDeleted && batch.deletedAt !== null)) {
      throw new NotFoundException('毕业批次不存在')
    }

    return batch
  }

  /** 内部管理场景（创建/流转/回收站等）使用，调用方已校验全校范围 */
  async findDetail(id: string, includeDeleted = false): Promise<GraduationBatchDetail> {
    const batch = await this.findById(id, includeDeleted)

    return this.toDetail(batch, { kind: 'ALL' })
  }

  /** 面向普通读取接口：批次必须包含至少一名范围内的学生才能被看到 */
  async findScopedDetail(
    id: string,
    scope: OrganizationScope,
    includeDeleted = false,
  ): Promise<GraduationBatchDetail> {
    const batch = await this.prisma.graduationBatch.findFirst({
      where: {
        id,
        ...(includeDeleted ? {} : { deletedAt: null }),
        ...batchScopeWhere(scope),
      },
    })

    if (batch === null) throw new NotFoundException('毕业批次不存在')

    return this.toDetail(batch, scope)
  }

  async transition(
    id: string,
    status: GraduationBatchStatus,
    actorId: string,
  ): Promise<GraduationBatchItem> {
    const batch = await this.findById(id)
    const allowed = ALLOWED_TRANSITIONS[batch.status]

    if (!allowed.includes(status)) {
      throw new ConflictException(`批次状态不能从 ${batch.status} 流转为 ${status}`)
    }

    const updated = await this.prisma.graduationBatch.update({
      where: { id },
      data: { status },
    })

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'graduation.batch.transition',
      targetType: 'GRADUATION_BATCH',
      targetId: id,
      before: { status: batch.status },
      after: { status },
    })

    const total = await this.prisma.batchStudent.count({ where: { batchId: id } })

    return this.toItem(updated, total)
  }

  /** 批次必须处于可导入状态；归档与已完成批次只读 */
  async assertImportable(id: string): Promise<GraduationBatchModel> {
    const batch = await this.findById(id)

    if (!isImportable(batch.status)) {
      throw new ConflictException(`批次当前状态 ${batch.status} 不允许导入学生名单`)
    }

    return batch
  }

  async listStudents(params: BatchStudentListParams) {
    const where = {
      batchId: params.batchId,
      studentProfile: {
        ...(params.classIds === null ? {} : { classId: { in: params.classIds } }),
        ...(params.studentNo === undefined ? {} : { studentNo: params.studentNo }),
        ...(params.realName === undefined
          ? {}
          : { user: { realName: { contains: params.realName } } }),
        ...(params.classId === undefined ? {} : { classId: params.classId }),
        ...(params.majorId === undefined || params.classId !== undefined
          ? {}
          : { class: { parentId: params.majorId } }),
        ...(params.departmentId === undefined ||
        params.classId !== undefined ||
        params.majorId !== undefined
          ? {}
          : { class: { parent: { parentId: params.departmentId } } }),
        ...(params.keyword === undefined
          ? {}
          : {
              OR: [
                { studentNo: { contains: params.keyword } },
                { user: { realName: { contains: params.keyword } } },
              ],
            }),
      },
    }

    const result = await paginate(
      { page: params.page, pageSize: params.pageSize },
      (args) =>
        this.prisma.batchStudent.findMany({
          where,
          orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
          include: {
            studentProfile: {
              include: {
                /* 档案可先于账号存在，姓名回退到档案 name */
                user: { select: { realName: true } },
                class: { include: { parent: { include: { parent: true } } } },
              },
            },
          },
          ...args,
        }),
      () => this.prisma.batchStudent.count({ where }),
    )

    return { ...result, list: result.list.map(toBatchStudentItem) }
  }

  /** 操作人密码二次校验，防止他人在已登录会话里误删批次 */
  async verifyActorPassword(actorId: string, password: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: { passwordHash: true, status: true },
    })

    if (user === null || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: 40101,
        data: null,
        message: '登录状态已失效，请重新登录',
      })
    }

    const valid = await argon2.verify(user.passwordHash, password)

    if (!valid) {
      throw new UnauthorizedException({ code: 40100, data: null, message: '当前密码不正确' })
    }
  }

  /** 软删除：移入回收站，关联的学生与导入记录全部保留 */
  async softDelete(id: string, actorId: string): Promise<GraduationBatchDetail> {
    const batch = await this.findById(id)

    const claimed = await this.prisma.graduationBatch.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date() },
    })

    if (claimed.count === 0) throw new ConflictException('该批次已移入回收站')

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'graduation.batch.soft_delete',
      targetType: 'GRADUATION_BATCH',
      targetId: id,
      before: { code: batch.code, status: batch.status },
      after: { movedToRecycleBin: true, retentionDays: RECYCLE_BIN_RETENTION_DAYS },
    })

    // 刚软删除的记录不能用常规 findDetail（会排除回收站记录）
    return this.findDetail(id, true)
  }

  /** 回收站列表：只保留 30 天内的记录，到期记录由 purgeExpired 永久清理 */
  async listRecycled(query: { page: number; pageSize: number }) {
    const cutoff = new Date(Date.now() - RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000)
    const where = { deletedAt: { not: null, gte: cutoff } }

    const result = await paginate(
      query,
      (args) =>
        this.prisma.graduationBatch.findMany({
          where,
          orderBy: { deletedAt: 'desc' },
          include: { _count: { select: { students: true } } },
          ...args,
        }),
      () => this.prisma.graduationBatch.count({ where }),
    )

    const list: RecycledBatchItem[] = result.list.map((row) => {
      const deletedAt = row.deletedAt as Date

      return {
        ...this.toItem(row, row._count.students),
        deletedAt: deletedAt.toISOString(),
        daysLeft: Math.max(
          0,
          RECYCLE_BIN_RETENTION_DAYS -
            Math.floor((Date.now() - deletedAt.getTime()) / (24 * 60 * 60 * 1000)),
        ),
      }
    })

    return { ...result, list }
  }

  /** 从回收站恢复 */
  async restore(id: string, actorId: string): Promise<GraduationBatchDetail> {
    const claimed = await this.prisma.graduationBatch.updateMany({
      where: { id, deletedAt: { not: null } },
      data: { deletedAt: null },
    })

    if (claimed.count === 0) throw new ConflictException('该批次不在回收站中')

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'graduation.batch.restore',
      targetType: 'GRADUATION_BATCH',
      targetId: id,
      after: { restored: true },
    })

    return this.findDetail(id)
  }

  /**
   * 永久删除批次及其关联数据。
   *
   * 外键为 RESTRICT，必须在同一事务里先删子记录；
   * ImportRow 通过 ImportJob 的 ON DELETE CASCADE 自动清理。
   */
  async purge(id: string, actorId: string, actorType: 'USER' | 'SYSTEM' = 'USER'): Promise<void> {
    const batch = await this.prisma.graduationBatch.findUnique({ where: { id } })

    if (batch === null || batch.deletedAt === null) {
      throw new NotFoundException('回收站中没有该批次')
    }

    await this.prisma.$transaction(async (tx) => {
      // Selection 子表外键为 RESTRICT，必须先于批次学生与批次删除
      const prefs = await tx.studentPreference.findMany({
        where: { batchId: id },
        select: { id: true },
      })
      const prefIds = prefs.map((p) => p.id)
      await tx.studentPreferenceHistory.deleteMany({ where: { preferenceId: { in: prefIds } } })
      await tx.studentPreferenceItem.deleteMany({ where: { preferenceId: { in: prefIds } } })
      await tx.studentPreference.deleteMany({ where: { id: { in: prefIds } } })
      await tx.teacherShortlistItem.deleteMany({ where: { batchId: id } })
      await tx.teacherShortlist.deleteMany({ where: { batchId: id } })
      const matchRuns = await tx.selectionMatchRun.findMany({
        where: { batchId: id },
        select: { id: true },
      })
      await tx.selectionMatchResult.deleteMany({
        where: { runId: { in: matchRuns.map((r) => r.id) } },
      })
      await tx.selectionMatchRun.deleteMany({ where: { batchId: id } })
      await tx.teacherTopicPriority.deleteMany({ where: { batchId: id } })
      await tx.studentTopicAssignmentHistory.deleteMany({ where: { batchId: id } })
      await tx.studentTopicAssignment.deleteMany({ where: { batchId: id } })
      await tx.manualAdjustment.deleteMany({ where: { batchId: id } })
      await tx.selectionExitRecord.deleteMany({ where: { batchId: id } })
      await tx.selectionCoordinationDecision.deleteMany({ where: { batchId: id } })
      await tx.selectionParticipation.deleteMany({ where: { batchId: id } })
      await tx.selectionRound.deleteMany({ where: { batchId: id } })
      await tx.importJob.deleteMany({ where: { batchId: id } })
      await tx.batchStudent.deleteMany({ where: { batchId: id } })
      await tx.graduationBatch.delete({ where: { id } })

      await this.audit.record(
        {
          actor:
            actorType === 'SYSTEM'
              ? { type: 'SYSTEM', label: 'system.batch-recycle-bin' }
              : { type: 'USER', userId: actorId },
          action: 'graduation.batch.purge',
          targetType: 'GRADUATION_BATCH',
          targetId: id,
          source: actorType === 'SYSTEM' ? 'SYSTEM' : 'WEB',
          after: { code: batch.code, name: batch.name, academicYear: batch.academicYear },
        },
        tx,
      )
    })
  }

  /** 清理超过 30 天的回收站记录（按访问触发，无需常驻调度） */
  async purgeExpired(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000)

    const expired = await this.prisma.graduationBatch.findMany({
      where: { deletedAt: { lt: cutoff } },
      select: { id: true },
    })

    for (const row of expired) {
      try {
        await this.purge(row.id, 'system.batch-recycle-bin', 'SYSTEM')
      } catch {
        // 单条失败不影响其它到期记录，留待下次清理
      }
    }

    return expired.length
  }

  private async toDetail(
    batch: GraduationBatchModel,
    scope: OrganizationScope,
  ): Promise<GraduationBatchDetail> {
    const studentWhere: Prisma.BatchStudentWhereInput = {
      batchId: batch.id,
      ...batchStudentScopeWhere(scope),
    }
    const [total, active] = await Promise.all([
      this.prisma.batchStudent.count({ where: studentWhere }),
      this.prisma.batchStudent.count({ where: { ...studentWhere, status: 'ACTIVE' } }),
    ])

    return {
      ...this.toItem(batch, total),
      importable: isImportable(batch.status),
      activeStudentCount: active,
    }
  }

  private toItem(batch: GraduationBatchModel, studentCount: number): GraduationBatchItem {
    return {
      id: batch.id,
      code: batch.code,
      name: batch.name,
      academicYear: batch.academicYear,
      status: batch.status,
      startAt: batch.startAt?.toISOString() ?? null,
      endAt: batch.endAt?.toISOString() ?? null,
      studentCount,
      createdAt: batch.createdAt.toISOString(),
    }
  }
}

function toBatchStudentItem(row: {
  id: string
  studentProfileId: string
  status: 'ACTIVE' | 'WITHDRAWN' | 'COMPLETED'
  joinedAt: Date
  studentProfile: {
    studentNo: string
    name: string
    user: { realName: string } | null
    class: {
      id: string
      name: string
      code: string
      parent: { name: string; parent: { name: string } | null } | null
    } | null
  }
}): BatchStudentItem {
  const classUnit = row.studentProfile.class
  const major = classUnit?.parent ?? null
  const department = major?.parent ?? null

  return {
    id: row.id,
    studentProfileId: row.studentProfileId,
    studentNo: row.studentProfile.studentNo,
    realName: row.studentProfile.user?.realName ?? row.studentProfile.name,
    classId: classUnit?.id ?? null,
    className: classUnit?.name ?? null,
    classCode: classUnit?.code ?? null,
    majorName: major?.name ?? null,
    departmentName: department?.name ?? null,
    status: row.status,
    joinedAt: row.joinedAt.toISOString(),
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false

  const code = Reflect.get(error, 'code')

  return code === 'P2002'
}
