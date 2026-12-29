import type {
  CreateSelectionRoundInput,
  PaginatedData,
  SelectionParticipationItem,
  SelectionRoundDetail,
  SelectionRoundItem,
  SelectionRoundQuery,
} from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import type { Prisma } from '../../../generated/prisma/client.js'
import { paginate } from '../../common/utils/pagination.util.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import type { ConfigureParticipationsBody, UpdateSelectionRoundBody } from './selection.schema.js'

function batchScopeWhere(scope: OrganizationScope): Prisma.GraduationBatchWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的选择轮次组织范围')

  return {
    students: { some: { studentProfile: { classId: { in: scope.orgUnitIds } } } },
  }
}

function batchStudentScopeWhere(scope: OrganizationScope): Prisma.BatchStudentWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的参与范围组织权限')

  return { studentProfile: { classId: { in: scope.orgUnitIds } } }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  )
}

type RoundRow = Prisma.SelectionRoundGetPayload<{
  include: { batch: { select: { code: true; name: true } } }
}>

type TimeInput = Pick<
  CreateSelectionRoundInput,
  | 'preferenceStartAt'
  | 'preferenceEndAt'
  | 'teacherStartAt'
  | 'teacherEndAt'
  | 'selfSelectTeacherEndAt'
  | 'coordinationStartAt'
  | 'publishDeadlineAt'
>

interface TimeRange {
  preferenceStartAt: Date
  preferenceEndAt: Date
  teacherStartAt: Date
  teacherEndAt: Date
  selfSelectTeacherEndAt: Date | null
  coordinationStartAt: Date | null
  publishDeadlineAt: Date | null
}

function assertTimeOrder(t: TimeRange): void {
  if (t.preferenceStartAt >= t.preferenceEndAt) {
    throw new BadRequestException('志愿填报开始时间必须早于截止时间')
  }
  if (t.preferenceEndAt > t.teacherStartAt) {
    throw new BadRequestException('教师拟接收开始时间不得早于志愿填报截止时间')
  }
  if (t.teacherStartAt >= t.teacherEndAt) {
    throw new BadRequestException('教师拟接收开始时间必须早于截止时间')
  }
  if (t.coordinationStartAt && t.coordinationStartAt < t.teacherEndAt) {
    throw new BadRequestException('院系协调开始时间不得早于教师拟接收截止时间')
  }
  if (t.coordinationStartAt && t.publishDeadlineAt && t.publishDeadlineAt < t.coordinationStartAt) {
    throw new BadRequestException('统一发布截止时间不得早于院系协调开始时间')
  }
}

/**
 * 双向选择 P1：选择轮次与参与范围配置。
 *
 * - 参与范围由管理员显式配置，不默认把所有 BatchStudent 纳入双选；
 * - 不参加双选不代表退出毕业批次（不修改 BatchStudent.status）；
 * - 同一学生在同批次同轮次只能属于一种模式（DB 复合唯一键兜底）；
 * - 参与范围锁定后禁止修改，解锁必须填写原因并写审计。
 */
@Injectable()
export class SelectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: Partial<SelectionRoundQuery>,
    scope: OrganizationScope,
  ): Promise<PaginatedData<SelectionRoundItem>> {
    const where: Prisma.SelectionRoundWhereInput = {
      batch: { deletedAt: null, ...batchScopeWhere(scope) },
      ...(query.batchId ? { batchId: query.batchId } : {}),
    }

    const result = await paginate(
      { page: query.page ?? 1, pageSize: query.pageSize ?? 20 },
      (args) =>
        this.prisma.selectionRound.findMany({
          where,
          include: {
            batch: { select: { code: true, name: true } },
            _count: { select: { participations: true } },
          },
          orderBy: [{ batch: { academicYear: 'desc' } }, { roundNo: 'asc' }],
          ...args,
        }),
      () => this.prisma.selectionRound.count({ where }),
    )

    const rows = result.list as Array<RoundRow & { _count: { participations: number } }>

    const modeCounts = new Map<string, { BIDIRECTIONAL: number; SELF_SELECTION: number }>()
    const roundIds = rows.map((row) => row.id)

    if (roundIds.length > 0) {
      const grouped = await this.prisma.selectionParticipation.groupBy({
        by: ['roundId', 'mode'],
        where: {
          roundId: { in: roundIds },
          status: 'ACTIVE',
          ...this.participationWhere(scope),
        },
        _count: { _all: true },
      })

      for (const item of grouped) {
        const entry = modeCounts.get(item.roundId) ?? { BIDIRECTIONAL: 0, SELF_SELECTION: 0 }
        entry[item.mode] = item._count._all
        modeCounts.set(item.roundId, entry)
      }
    }

    return {
      ...result,
      list: rows.map((row) => this.toItem(row, toCounts(modeCounts.get(row.id)))),
    }
  }

  async findDetail(id: string, scope: OrganizationScope): Promise<SelectionRoundDetail> {
    const row = await this.prisma.selectionRound.findFirst({
      where: { id, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
      include: { batch: { select: { code: true, name: true } } },
    })

    if (!row) throw new NotFoundException('选择轮次不存在')

    const participations = await this.listParticipationRows(row.id, row.batchId, scope)

    const [bidirectionalCount, selfSelectionCount] = await Promise.all([
      this.prisma.selectionParticipation.count({
        where: {
          roundId: row.id,
          mode: 'BIDIRECTIONAL',
          status: 'ACTIVE',
          ...this.participationWhere(scope),
        },
      }),
      this.prisma.selectionParticipation.count({
        where: {
          roundId: row.id,
          mode: 'SELF_SELECTION',
          status: 'ACTIVE',
          ...this.participationWhere(scope),
        },
      }),
    ])

    return {
      ...this.toItem(row, { bidirectionalCount, selfSelectionCount }),
      participations: participations.map(toParticipationItem),
    }
  }

  async create(
    input: CreateSelectionRoundInput,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionRoundDetail> {
    await this.requireAccessibleBatch(input.batchId, scope)

    const times = this.toTimes(input)
    assertTimeOrder(times)

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const round = await tx.selectionRound.create({
          data: {
            batchId: input.batchId,
            roundNo: input.roundNo ?? 1,
            preferenceStartAt: times.preferenceStartAt,
            preferenceEndAt: times.preferenceEndAt,
            teacherStartAt: times.teacherStartAt,
            teacherEndAt: times.teacherEndAt,
            selfSelectTeacherEndAt: times.selfSelectTeacherEndAt ?? null,
            coordinationStartAt: times.coordinationStartAt ?? null,
            publishDeadlineAt: times.publishDeadlineAt ?? null,
            createdById: actorId,
          },
        })

        // 轮次级操作无单一学生组织节点，scopeOrgUnitId 为 null，批次信息放 after
        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.round.create',
            targetType: 'SELECTION_ROUND',
            targetId: round.id,
            after: {
              batchId: round.batchId,
              roundNo: round.roundNo,
              preferenceEndAt: round.preferenceEndAt.toISOString(),
              teacherEndAt: round.teacherEndAt.toISOString(),
            },
          },
          tx,
        )

        return round
      })

      return this.findDetail(created.id, scope)
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('该毕业批次下已存在相同编号的选择轮次')
      }
      throw error
    }
  }

  async update(
    id: string,
    input: UpdateSelectionRoundBody,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionRoundDetail> {
    const existing = await this.findRound(id, scope)
    this.assertNotParticipationLocked(existing)

    const times = this.toTimes(input)
    assertTimeOrder(times)

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.selectionRound.updateMany({
        where: { id, batchId: existing.batchId, participationLockedAt: null },
        data: {
          preferenceStartAt: times.preferenceStartAt,
          preferenceEndAt: times.preferenceEndAt,
          teacherStartAt: times.teacherStartAt,
          teacherEndAt: times.teacherEndAt,
          selfSelectTeacherEndAt: times.selfSelectTeacherEndAt ?? null,
          coordinationStartAt: times.coordinationStartAt ?? null,
          publishDeadlineAt: times.publishDeadlineAt ?? null,
        },
      })

      if (changed.count !== 1)
        throw new ConflictException('轮次已被其他操作更新或锁定，请刷新后重试')

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.round.update',
          targetType: 'SELECTION_ROUND',
          targetId: id,
          after: {
            batchId: existing.batchId,
            preferenceEndAt: times.preferenceEndAt.toISOString(),
            teacherEndAt: times.teacherEndAt.toISOString(),
          },
        },
        tx,
      )
    })

    return this.findDetail(id, scope)
  }

  async configureParticipations(
    id: string,
    input: ConfigureParticipationsBody,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionRoundDetail> {
    const existing = await this.findRound(id, scope)
    this.assertNotParticipationLocked(existing)

    return this.prisma
      .$transaction(async (tx) => {
        await this.lockRoundRow(tx, id)

        const current = await tx.selectionRound.findUnique({ where: { id } })
        if (!current || current.participationLockedAt !== null) {
          throw new ConflictException('参与范围已锁定，请先解锁后再修改')
        }

        const allowedStudents = await tx.batchStudent.findMany({
          where: {
            batchId: existing.batchId,
            status: 'ACTIVE',
            ...batchStudentScopeWhere(scope),
          },
          select: { id: true },
        })
        const allowedIds = new Set(allowedStudents.map((row) => row.id))

        const requestedIds = input.items.map((item) => item.batchStudentId)
        if (new Set(requestedIds).size !== requestedIds.length) {
          throw new BadRequestException('同一学生不能重复配置参与模式')
        }
        for (const batchStudentId of requestedIds) {
          if (!allowedIds.has(batchStudentId)) {
            throw new BadRequestException('参与学生必须属于本批次且处于授权组织范围内')
          }
        }

        // 删除不在本次名单中的参与配置（仅删除授权范围内的行）
        await tx.selectionParticipation.deleteMany({
          where: {
            batchId: existing.batchId,
            roundId: id,
            batchStudentId: { notIn: requestedIds },
            batchStudent: batchStudentScopeWhere(scope),
          },
        })

        for (const item of input.items) {
          await tx.selectionParticipation.upsert({
            where: {
              batchId_roundId_batchStudentId: {
                batchId: existing.batchId,
                roundId: id,
                batchStudentId: item.batchStudentId,
              },
            },
            create: {
              batchId: existing.batchId,
              roundId: id,
              batchStudentId: item.batchStudentId,
              mode: item.mode,
              status: 'ACTIVE',
              configuredById: actorId,
            },
            update: {
              mode: item.mode,
              status: 'ACTIVE',
              configuredById: actorId,
              configuredAt: new Date(),
            },
          })
        }

        const now = new Date()
        await tx.selectionRound.update({
          where: { id },
          data: {
            participationConfiguredAt: now,
            participationConfiguredById: actorId,
            ...(input.lock ? { participationLockedAt: now, participationLockedById: actorId } : {}),
          },
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: input.lock
              ? 'selection.participation.configure_and_lock'
              : 'selection.participation.configure',
            targetType: 'SELECTION_ROUND',
            targetId: id,
            after: {
              batchId: existing.batchId,
              bidirectionalCount: input.items.filter((i) => i.mode === 'BIDIRECTIONAL').length,
              selfSelectionCount: input.items.filter((i) => i.mode === 'SELF_SELECTION').length,
              locked: Boolean(input.lock),
            },
          },
          tx,
        )

        return id
      })
      .then(() => this.findDetail(id, scope))
  }

  async lockParticipations(
    id: string,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionRoundDetail> {
    const existing = await this.findRound(id, scope)

    await this.prisma.$transaction(async (tx) => {
      await this.lockRoundRow(tx, id)

      const changed = await tx.selectionRound.updateMany({
        where: { id, batchId: existing.batchId, participationLockedAt: null },
        data: { participationLockedAt: new Date(), participationLockedById: actorId },
      })

      if (changed.count !== 1) throw new ConflictException('参与范围已锁定或已被其他操作更新')

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.participation.lock',
          targetType: 'SELECTION_ROUND',
          targetId: id,
          after: { batchId: existing.batchId, locked: true },
        },
        tx,
      )
    })

    return this.findDetail(id, scope)
  }

  async unlockParticipations(
    id: string,
    reason: string,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionRoundDetail> {
    const existing = await this.findRound(id, scope)
    if (existing.participationLockedAt === null) {
      throw new ConflictException('参与范围尚未锁定，无需解锁')
    }

    await this.prisma.$transaction(async (tx) => {
      await this.lockRoundRow(tx, id)

      const changed = await tx.selectionRound.updateMany({
        where: { id, batchId: existing.batchId, participationLockedAt: { not: null } },
        data: {
          participationLockedAt: null,
          participationLockedById: null,
        },
      })

      if (changed.count !== 1) throw new ConflictException('参与范围锁定状态已被其他操作更新')

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.participation.unlock',
          targetType: 'SELECTION_ROUND',
          targetId: id,
          reason,
          before: { lockedAt: existing.participationLockedAt?.toISOString() ?? null },
          after: { batchId: existing.batchId, unlocked: true },
        },
        tx,
      )
    })

    return this.findDetail(id, scope)
  }

  async listParticipations(
    id: string,
    scope: OrganizationScope,
  ): Promise<SelectionParticipationItem[]> {
    const existing = await this.findRound(id, scope)
    const rows = await this.listParticipationRows(existing.id, existing.batchId, scope)
    return rows.map(toParticipationItem)
  }

  // ---------------------------------------------------------------------------
  // 内部辅助
  // ---------------------------------------------------------------------------

  private async requireAccessibleBatch(batchId: string, scope: OrganizationScope): Promise<void> {
    const batch = await this.prisma.graduationBatch.findFirst({
      where: { id: batchId, deletedAt: null, ...batchScopeWhere(scope) },
      select: { id: true, status: true },
    })

    if (!batch) throw new NotFoundException('毕业批次不存在或不在授权组织范围内')
    if (batch.status === 'COMPLETED' || batch.status === 'ARCHIVED') {
      throw new BadRequestException('该毕业批次已结束，不能配置选择轮次')
    }
  }

  private async findRound(id: string, scope: OrganizationScope): Promise<RoundRow> {
    const row = await this.prisma.selectionRound.findFirst({
      where: { id, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
      include: { batch: { select: { code: true, name: true } } },
    })

    if (!row) throw new NotFoundException('选择轮次不存在或不在授权组织范围内')
    return row
  }

  private assertNotParticipationLocked(row: { participationLockedAt: Date | null }): void {
    if (row.participationLockedAt !== null) {
      throw new ConflictException('参与范围已锁定，请先解锁后再修改')
    }
  }

  private participationWhere(scope: OrganizationScope): Prisma.SelectionParticipationWhereInput {
    if (scope.kind === 'ALL') return {}
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的参与范围组织权限')

    return { batchStudent: { studentProfile: { classId: { in: scope.orgUnitIds } } } }
  }

  private async listParticipationRows(roundId: string, batchId: string, scope: OrganizationScope) {
    return this.prisma.selectionParticipation.findMany({
      where: {
        roundId,
        batchId,
        status: 'ACTIVE',
        ...this.participationWhere(scope),
      },
      include: {
        batchStudent: {
          include: {
            studentProfile: {
              include: {
                user: { select: { realName: true } },
                class: {
                  include: { parent: { include: { parent: true } } },
                },
              },
            },
          },
        },
      },
      orderBy: [{ mode: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    })
  }

  private toTimes(input: TimeInput): TimeRange {
    return {
      preferenceStartAt: new Date(input.preferenceStartAt),
      preferenceEndAt: new Date(input.preferenceEndAt),
      teacherStartAt: new Date(input.teacherStartAt),
      teacherEndAt: new Date(input.teacherEndAt),
      selfSelectTeacherEndAt: input.selfSelectTeacherEndAt
        ? new Date(input.selfSelectTeacherEndAt)
        : null,
      coordinationStartAt: input.coordinationStartAt ? new Date(input.coordinationStartAt) : null,
      publishDeadlineAt: input.publishDeadlineAt ? new Date(input.publishDeadlineAt) : null,
    }
  }

  private async lockRoundRow(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM selection_rounds WHERE id = ${id} FOR UPDATE
    `

    if (rows.length !== 1) throw new NotFoundException('选择轮次不存在')
  }

  private toItem(
    row: RoundRow,
    counts: { bidirectionalCount: number; selfSelectionCount: number },
  ): SelectionRoundItem {
    return {
      id: row.id,
      batchId: row.batchId,
      batchCode: row.batch.code,
      batchName: row.batch.name,
      roundNo: row.roundNo,
      preferenceStartAt: row.preferenceStartAt.toISOString(),
      preferenceEndAt: row.preferenceEndAt.toISOString(),
      teacherStartAt: row.teacherStartAt.toISOString(),
      teacherEndAt: row.teacherEndAt.toISOString(),
      selfSelectTeacherEndAt: row.selfSelectTeacherEndAt?.toISOString() ?? null,
      coordinationStartAt: row.coordinationStartAt?.toISOString() ?? null,
      publishDeadlineAt: row.publishDeadlineAt?.toISOString() ?? null,
      participationConfiguredAt: row.participationConfiguredAt?.toISOString() ?? null,
      participationLockedAt: row.participationLockedAt?.toISOString() ?? null,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      bidirectionalCount: counts.bidirectionalCount,
      selfSelectionCount: counts.selfSelectionCount,
      createdAt: row.createdAt.toISOString(),
    }
  }
}

function toCounts(counts?: { BIDIRECTIONAL: number; SELF_SELECTION: number }): {
  bidirectionalCount: number
  selfSelectionCount: number
} {
  return {
    bidirectionalCount: counts?.BIDIRECTIONAL ?? 0,
    selfSelectionCount: counts?.SELF_SELECTION ?? 0,
  }
}

type ParticipationRow = Awaited<ReturnType<SelectionService['listParticipationRows']>>[number]

function toParticipationItem(row: ParticipationRow): SelectionParticipationItem {
  const profile = row.batchStudent.studentProfile
  const classUnit = profile.class
  const major = classUnit?.parent ?? null
  const department = major?.parent ?? null

  return {
    id: row.id,
    batchStudentId: row.batchStudentId,
    studentProfileId: profile.id,
    studentNo: profile.studentNo,
    realName: profile.user?.realName ?? profile.name,
    classId: classUnit?.id ?? null,
    className: classUnit?.name ?? null,
    majorName: major?.name ?? null,
    departmentName: department?.name ?? null,
    mode: row.mode,
    status: row.status,
    configuredAt: row.configuredAt.toISOString(),
  }
}

// 复用 shared 类型以保持 DTO 契约一致
export type { CreateSelectionRoundInput }
