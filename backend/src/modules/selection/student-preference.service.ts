import type {
  AdminPreferenceItem,
  MyPreferenceOverview,
  StudentPreferenceHistoryDto,
  StudentPreferenceItemDto,
} from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import type { Prisma } from '../../../generated/prisma/client.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import type { SubmitPreferenceBody } from './selection.schema.js'

type RoundBatchRow = Prisma.SelectionRoundGetPayload<{
  include: { batch: { select: { code: true; name: true; status: true } } }
}>

type PreferenceFullRow = Prisma.StudentPreferenceGetPayload<{
  include: { items: { include: { topic: { include: { versions: true } } } } }
}>

const PREF_ITEMS_INCLUDE = {
  items: {
    orderBy: { priority: 'asc' as const },
    include: { topic: { include: { versions: true } } },
  },
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  )
}

function batchScopeWhere(scope: OrganizationScope): Prisma.GraduationBatchWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的志愿管理组织范围')

  return {
    students: { some: { studentProfile: { classId: { in: scope.orgUnitIds } } } },
  }
}

/**
 * 双向选择 P2：学生志愿填报、风险知情确认、撤回、锁定与特殊解锁。
 *
 * - 只有 SelectionParticipation(mode=BIDIRECTIONAL, ACTIVE) 的学生可提交志愿；
 * - 课题口径（11.12 已确认）：同批次 PUBLISHED 且 publishedVersion != null；
 * - 截止时间由数据库轮次配置决定；特殊解锁后重提窗口不超过 teacherStartAt；
 * - 每次提交/撤回/解锁都写 StudentPreferenceHistory 与 AuditService 审计。
 */
@Injectable()
export class StudentPreferenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getMyOverview(batchId: string | undefined, actorId: string): Promise<MyPreferenceOverview> {
    const participation = await this.resolveMyParticipation(batchId, actorId)
    const round = await this.loadRound(participation.roundId)

    await this.advanceLockIfNeeded(round)

    const freshRound = await this.loadRound(round.id)
    const preference = await this.prisma.studentPreference.findFirst({
      where: {
        roundId: freshRound.id,
        batchStudentId: participation.batchStudentId,
      },
      include: PREF_ITEMS_INCLUDE,
    })

    const history = await this.prisma.studentPreferenceHistory.findMany({
      where: { preferenceId: preference?.id ?? '00000000-0000-0000-0000-000000000000' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    })

    const now = new Date()
    const effectiveDeadline = this.effectiveDeadline(freshRound, preference)
    const isLocked =
      preference?.status === 'LOCKED' ||
      now >= effectiveDeadline ||
      !this.canSubmitBatch(freshRound)

    return {
      round: this.toRoundItem(freshRound),
      serverNow: now.toISOString(),
      isOpen: !isLocked,
      isLocked,
      effectiveDeadline: effectiveDeadline.toISOString(),
      preference: preference ? this.toPreferenceDto(preference) : null,
      history: history.map(toHistoryDto),
    }
  }

  async submitMyPreference(
    input: SubmitPreferenceBody,
    actorId: string,
  ): Promise<MyPreferenceOverview> {
    const count = input.items.length
    if (count === 0) throw new BadRequestException('至少填报 1 个志愿')
    if (count > 3) throw new BadRequestException('最多填报 3 个志愿')

    const sortedPriorities = input.items.map((i) => i.priority).toSorted((a, b) => a - b)
    const expectedPriorities = Array.from({ length: count }, (_, index) => index + 1)
    if (sortedPriorities.some((value, index) => value !== expectedPriorities[index])) {
      throw new BadRequestException('志愿优先级必须从 1 连续排列')
    }

    const topicIds = input.items.map((item) => item.topicId)
    if (new Set(topicIds).size !== topicIds.length) {
      throw new BadRequestException('同一课题不能重复填报为多个志愿')
    }

    if (count < 3 && !input.riskAcknowledged) {
      throw new BadRequestException('少于 3 个志愿时须勾选风险知情确认')
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const round = await this.lockRoundInTx(tx, input.roundId)
        const { batchStudentId, classId } = await this.resolveParticipantInTx(tx, round, actorId)

        const now = new Date()
        const existing = await tx.studentPreference.findUnique({
          where: {
            batchId_roundId_batchStudentId: {
              batchId: round.batchId,
              roundId: round.id,
              batchStudentId,
            },
          },
          include: { items: true },
        })

        const effectiveDeadline = this.effectiveDeadline(round, existing)
        if (
          !this.canSubmitBatch(round) ||
          now >= effectiveDeadline ||
          existing?.status === 'LOCKED'
        ) {
          throw new ConflictException('志愿已截止锁定，无法提交或修改')
        }

        // 课题口径（11.12）：同批次 PUBLISHED 且 publishedVersion 非空
        const topics = await tx.topic.findMany({
          where: {
            id: { in: topicIds },
            batchId: round.batchId,
            status: 'PUBLISHED',
            publishedVersion: { not: null },
          },
          select: { id: true, publishedVersion: true },
        })

        if (topics.length !== topicIds.length) {
          throw new BadRequestException('存在不可填报的课题（仅限本批次已正式发布课题）')
        }
        const versionByTopic = new Map(topics.map((t) => [t.id, t.publishedVersion!]))

        // 幂等：内容、版本快照与风险确认状态完全相同的重复提交直接返回
        if (
          existing &&
          existing.status === 'SUBMITTED' &&
          this.isIdentical(existing.items, input.items, versionByTopic)
        ) {
          if (
            count < 3 === (existing.riskAcknowledgedAt !== null) &&
            input.riskAcknowledged === (existing.riskAcknowledgedAt !== null)
          ) {
            return
          }
        }

        if (
          input.expectedVersion !== undefined &&
          existing &&
          input.expectedVersion !== existing.version
        ) {
          throw new ConflictException('志愿已被其他请求更新，请刷新后重试')
        }

        const version = (existing?.version ?? 0) + 1
        const riskAckAt = count < 3 ? now : null
        const itemData = input.items.map((item) => ({
          topicId: item.topicId,
          priority: item.priority,
          topicVersion: versionByTopic.get(item.topicId)!,
        }))

        let preferenceId: string
        if (existing) {
          const changed = await tx.studentPreference.updateMany({
            where: { id: existing.id, version: existing.version },
            data: {
              version,
              status: 'SUBMITTED',
              preferenceCount: count,
              riskAcknowledgedAt: riskAckAt,
              riskAcknowledgedById: riskAckAt ? actorId : null,
              submittedAt: now,
              lockedAt: null,
            },
          })
          if (changed.count !== 1) throw new ConflictException('志愿已被其他请求更新，请刷新后重试')
          preferenceId = existing.id
          await tx.studentPreferenceItem.deleteMany({ where: { preferenceId } })
        } else {
          const created = await tx.studentPreference.create({
            data: {
              batchId: round.batchId,
              roundId: round.id,
              batchStudentId,
              version: 1,
              status: 'SUBMITTED',
              preferenceCount: count,
              riskAcknowledgedAt: riskAckAt,
              riskAcknowledgedById: riskAckAt ? actorId : null,
              submittedAt: now,
            },
          })
          preferenceId = created.id
        }

        await tx.studentPreferenceItem.createMany({
          data: itemData.map((item) => ({
            ...item,
            preferenceId,
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId,
          })),
        })

        await tx.studentPreferenceHistory.create({
          data: {
            preferenceId,
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId,
            version,
            eventType: 'SUBMIT',
            preferenceCount: count,
            riskAcknowledgedAt: riskAckAt,
            snapshot: { items: itemData },
            actorType: 'USER',
            actorUserId: actorId,
          },
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.preference.submit',
            targetType: 'STUDENT_PREFERENCE',
            targetId: preferenceId,
            scopeOrgUnitId: classId,
            after: {
              batchId: round.batchId,
              roundId: round.id,
              version,
              preferenceCount: count,
              riskAcknowledgedAt: riskAckAt?.toISOString() ?? null,
            },
          },
          tx,
        )
      })
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('志愿存在并发重复提交或重复课题，请刷新后重试')
      }
      throw error
    }

    const round = await this.loadRound(input.roundId)
    return this.getMyOverview(round.batchId, actorId)
  }

  async withdrawMyPreference(roundId: string, actorId: string): Promise<MyPreferenceOverview> {
    await this.prisma.$transaction(async (tx) => {
      const round = await this.lockRoundInTx(tx, roundId)
      const { batchStudentId, classId } = await this.resolveParticipantInTx(tx, round, actorId)

      const now = new Date()
      const existing = await tx.studentPreference.findUnique({
        where: {
          batchId_roundId_batchStudentId: {
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId,
          },
        },
        include: { items: true },
      })

      if (!existing || existing.status === 'WITHDRAWN') return

      const effectiveDeadline = this.effectiveDeadline(round, existing)
      if (!this.canSubmitBatch(round) || now >= effectiveDeadline || existing.status === 'LOCKED') {
        throw new ConflictException('志愿已截止锁定，无法撤回')
      }

      const snapshotItems = existing.items
        .map((item) => ({ priority: item.priority, topicId: item.topicId }))
        .toSorted((a, b) => a.priority - b.priority)

      await tx.studentPreferenceItem.deleteMany({ where: { preferenceId: existing.id } })
      await tx.studentPreference.updateMany({
        where: { id: existing.id },
        data: {
          status: 'WITHDRAWN',
          preferenceCount: 0,
          riskAcknowledgedAt: null,
          riskAcknowledgedById: null,
        },
      })

      await tx.studentPreferenceHistory.create({
        data: {
          preferenceId: existing.id,
          batchId: round.batchId,
          roundId: round.id,
          batchStudentId,
          version: existing.version,
          eventType: 'WITHDRAW',
          preferenceCount: 0,
          snapshot: { items: snapshotItems },
          actorType: 'USER',
          actorUserId: actorId,
        },
      })

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.preference.withdraw',
          targetType: 'STUDENT_PREFERENCE',
          targetId: existing.id,
          scopeOrgUnitId: classId,
          after: { batchId: round.batchId, roundId: round.id, withdrawn: true },
        },
        tx,
      )
    })

    const round = await this.loadRound(roundId)
    return this.getMyOverview(round.batchId, actorId)
  }

  async unlockPreference(
    preferenceId: string,
    reason: string,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<MyPreferenceOverview> {
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的志愿解锁组织范围')
    if (!reason.trim()) throw new BadRequestException('解锁原因不能为空')

    const result = await this.prisma.$transaction(async (tx) => {
      const pref = await tx.studentPreference.findUnique({
        where: { id: preferenceId },
        include: {
          batchStudent: { include: { studentProfile: { select: { classId: true } } } },
          items: true,
        },
      })
      if (!pref) throw new NotFoundException('志愿记录不存在')

      if (
        scope.kind === 'SUBTREE' &&
        (!pref.batchStudent.studentProfile.classId ||
          !scope.orgUnitIds.includes(pref.batchStudent.studentProfile.classId))
      ) {
        throw organizationForbidden('该学生不在授权组织范围内')
      }

      const round = await this.lockRoundInTx(tx, pref.roundId)
      const now = new Date()
      const alreadyLockedByTime =
        pref.status === 'LOCKED' || now >= this.effectiveDeadline(round, pref)

      if (!alreadyLockedByTime) throw new ConflictException('该志愿尚未锁定，无需解锁')

      await tx.studentPreference.update({
        where: { id: pref.id },
        data: {
          status: 'SUBMITTED',
          unlockedAt: now,
          unlockedById: actorId,
          unlockReason: reason.trim(),
          lockedAt: null,
        },
      })

      await tx.studentPreferenceHistory.create({
        data: {
          preferenceId: pref.id,
          batchId: pref.batchId,
          roundId: pref.roundId,
          batchStudentId: pref.batchStudentId,
          version: pref.version,
          eventType: 'UNLOCK',
          preferenceCount: pref.preferenceCount,
          riskAcknowledgedAt: pref.riskAcknowledgedAt,
          snapshot: {
            items: pref.items.map((item) => ({
              topicId: item.topicId,
              priority: item.priority,
              topicVersion: item.topicVersion,
            })),
          },
          actorType: 'USER',
          actorUserId: actorId,
          reason: reason.trim(),
        },
      })

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.preference.unlock',
          targetType: 'STUDENT_PREFERENCE',
          targetId: pref.id,
          scopeOrgUnitId: pref.batchStudent.studentProfile.classId,
          reason: reason.trim(),
          before: { status: pref.status, lockedAt: pref.lockedAt?.toISOString() ?? null },
          after: { batchId: pref.batchId, unlocked: true, unlockedAt: now.toISOString() },
        },
        tx,
      )

      return pref
    })

    const round = await this.loadRound(result.roundId)
    return this.getMyOverviewForBatchStudent(round, result.batchStudentId)
  }

  async listRoundPreferences(
    roundId: string,
    scope: OrganizationScope,
  ): Promise<AdminPreferenceItem[]> {
    const round = await this.prisma.selectionRound.findFirst({
      where: { id: roundId, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
    })
    if (!round) throw new NotFoundException('选择轮次不存在或不在授权范围内')

    const rows = await this.prisma.studentPreference.findMany({
      where: {
        roundId,
        ...(scope.kind === 'SUBTREE'
          ? { batchStudent: { studentProfile: { classId: { in: scope.orgUnitIds } } } }
          : {}),
      },
      include: {
        batchStudent: {
          include: {
            studentProfile: {
              include: { user: { select: { realName: true } }, class: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: [{ submittedAt: 'desc' }, { createdAt: 'desc' }],
    })

    return rows.map((row) => ({
      id: row.id,
      batchStudentId: row.batchStudentId,
      studentNo: row.batchStudent.studentProfile.studentNo,
      realName:
        row.batchStudent.studentProfile.user?.realName ?? row.batchStudent.studentProfile.name,
      className: row.batchStudent.studentProfile.class?.name ?? null,
      status: row.status,
      version: row.version,
      preferenceCount: row.preferenceCount,
      riskAcknowledgedAt: row.riskAcknowledgedAt?.toISOString() ?? null,
      unlockedAt: row.unlockedAt?.toISOString() ?? null,
      submittedAt: row.submittedAt?.toISOString() ?? null,
    }))
  }

  // ---------------------------------------------------------------------------
  // 内部辅助
  // ---------------------------------------------------------------------------

  private canSubmitBatch(round: RoundBatchRow): boolean {
    return round.batch.status !== 'COMPLETED' && round.batch.status !== 'ARCHIVED'
  }

  private effectiveDeadline(
    round: { preferenceEndAt: Date; teacherStartAt: Date },
    pref: { unlockedAt: Date | null } | null,
  ): Date {
    return pref?.unlockedAt ? round.teacherStartAt : round.preferenceEndAt
  }

  private async resolveMyParticipation(batchId: string | undefined, actorId: string) {
    const candidates = await this.prisma.batchStudent.findMany({
      where: {
        studentProfile: { userId: actorId },
        status: 'ACTIVE',
        ...(batchId ? { batchId } : {}),
      },
      select: { id: true, batchId: true },
    })

    const participations = await this.prisma.selectionParticipation.findMany({
      where: {
        batchStudentId: { in: candidates.map((c) => c.id) },
        mode: 'BIDIRECTIONAL',
        status: 'ACTIVE',
      },
      orderBy: [{ createdAt: 'desc' }],
    })

    const participation = participations[0]
    if (!participation) {
      throw new ForbiddenException('你未参与当前批次的双向选择')
    }

    return participation
  }

  private async resolveParticipantInTx(
    tx: Prisma.TransactionClient,
    round: RoundBatchRow,
    actorId: string,
  ) {
    const batch = await tx.graduationBatch.findFirst({
      where: { id: round.batchId, deletedAt: null },
      select: { status: true },
    })
    if (!batch || batch.status === 'COMPLETED' || batch.status === 'ARCHIVED') {
      throw new BadRequestException('毕业批次已结束，不能填报志愿')
    }

    const batchStudent = await tx.batchStudent.findFirst({
      where: {
        batchId: round.batchId,
        studentProfile: { userId: actorId },
        status: 'ACTIVE',
      },
      select: { id: true, studentProfile: { select: { classId: true } } },
    })

    if (!batchStudent) throw new ForbiddenException('你不是该批次有效参与学生')

    const participation = await tx.selectionParticipation.findUnique({
      where: {
        batchId_roundId_batchStudentId: {
          batchId: round.batchId,
          roundId: round.id,
          batchStudentId: batchStudent.id,
        },
      },
      select: { mode: true, status: true },
    })

    if (
      !participation ||
      participation.status !== 'ACTIVE' ||
      participation.mode !== 'BIDIRECTIONAL'
    ) {
      throw new ForbiddenException('你未参与本轮双向选择，不能填报志愿')
    }

    return { batchStudentId: batchStudent.id, classId: batchStudent.studentProfile.classId }
  }

  private async lockRoundInTx(
    tx: Prisma.TransactionClient,
    roundId: string,
  ): Promise<RoundBatchRow> {
    await tx.$queryRaw`SELECT id FROM selection_rounds WHERE id = ${roundId} FOR UPDATE`

    const round = await tx.selectionRound.findUnique({
      where: { id: roundId },
      include: { batch: { select: { code: true, name: true, status: true } } },
    })
    if (!round) throw new NotFoundException('选择轮次不存在')
    return round
  }

  private async advanceLockIfNeeded(round: RoundBatchRow): Promise<void> {
    const now = new Date()
    if (now < round.preferenceEndAt) return

    await this.prisma.$transaction(async (tx) => {
      await this.lockRoundInTx(tx, round.id)

      const due = await tx.studentPreference.findMany({
        where: { roundId: round.id, status: 'SUBMITTED', unlockedAt: null },
      })

      for (const pref of due) {
        const changed = await tx.studentPreference.updateMany({
          where: { id: pref.id, status: 'SUBMITTED' },
          data: { status: 'LOCKED', lockedAt: round.preferenceEndAt },
        })
        if (changed.count !== 1) continue

        await tx.studentPreferenceHistory.create({
          data: {
            preferenceId: pref.id,
            batchId: pref.batchId,
            roundId: pref.roundId,
            batchStudentId: pref.batchStudentId,
            version: pref.version,
            eventType: 'LOCK',
            preferenceCount: pref.preferenceCount,
            riskAcknowledgedAt: pref.riskAcknowledgedAt,
            snapshot: { lockedAt: round.preferenceEndAt.toISOString() },
            actorType: 'SYSTEM',
          },
        })
      }
    })
  }

  private async loadRound(roundId: string): Promise<RoundBatchRow> {
    const round = await this.prisma.selectionRound.findUnique({
      where: { id: roundId },
      include: { batch: { select: { code: true, name: true, status: true } } },
    })
    if (!round) throw new NotFoundException('选择轮次不存在')
    return round
  }

  private isIdentical(
    existingItems: Array<{ topicId: string; priority: number; topicVersion: number }>,
    inputItems: Array<{ topicId: string; priority: number }>,
    versionByTopic: Map<string, number>,
  ): boolean {
    if (existingItems.length !== inputItems.length) return false

    const sortedExisting = existingItems.toSorted((a, b) => a.priority - b.priority)
    const sortedInput = inputItems.toSorted((a, b) => a.priority - b.priority)

    return sortedExisting.every((item, index) => {
      const target = sortedInput[index]!
      return (
        item.topicId === target.topicId &&
        item.priority === target.priority &&
        item.topicVersion === versionByTopic.get(target.topicId)
      )
    })
  }

  private toRoundItem(row: RoundBatchRow) {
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
      bidirectionalCount: 0,
      selfSelectionCount: 0,
      createdAt: row.createdAt.toISOString(),
    }
  }

  private toPreferenceDto(row: PreferenceFullRow) {
    const items: StudentPreferenceItemDto[] = row.items
      .toSorted((a, b) => a.priority - b.priority)
      .map((item) => {
        const versionRow = item.topic.versions.find((v) => v.version === item.topicVersion)
        return {
          id: item.id,
          topicId: item.topicId,
          topicCode: item.topic.code,
          topicTitle: versionRow?.title ?? '',
          priority: item.priority,
          topicVersion: item.topicVersion,
        }
      })

    return {
      id: row.id,
      roundId: row.roundId,
      batchId: row.batchId,
      batchStudentId: row.batchStudentId,
      status: row.status,
      version: row.version,
      preferenceCount: row.preferenceCount,
      riskAcknowledgedAt: row.riskAcknowledgedAt?.toISOString() ?? null,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      lockedAt: row.lockedAt?.toISOString() ?? null,
      unlockedAt: row.unlockedAt?.toISOString() ?? null,
      unlockReason: row.unlockReason,
      items,
    }
  }

  private async getMyOverviewForBatchStudent(
    round: RoundBatchRow,
    batchStudentId: string,
  ): Promise<MyPreferenceOverview> {
    await this.advanceLockIfNeeded(round)
    const freshRound = await this.loadRound(round.id)
    const preference = await this.prisma.studentPreference.findFirst({
      where: { roundId: freshRound.id, batchStudentId },
      include: PREF_ITEMS_INCLUDE,
    })
    const history = await this.prisma.studentPreferenceHistory.findMany({
      where: { preferenceId: preference?.id ?? '00000000-0000-0000-0000-000000000000' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    })
    const now = new Date()
    const effectiveDeadline = this.effectiveDeadline(freshRound, preference)
    const isLocked = preference?.status === 'LOCKED' || now >= effectiveDeadline

    return {
      round: this.toRoundItem(freshRound),
      serverNow: now.toISOString(),
      isOpen: !isLocked,
      isLocked,
      effectiveDeadline: effectiveDeadline.toISOString(),
      preference: preference ? this.toPreferenceDto(preference) : null,
      history: history.map(toHistoryDto),
    }
  }
}

function toHistoryDto(row: {
  id: string
  version: number
  eventType: string
  preferenceCount: number
  riskAcknowledgedAt: Date | null
  snapshot: Prisma.JsonValue
  reason: string | null
  createdAt: Date
}): StudentPreferenceHistoryDto {
  return {
    id: row.id,
    version: row.version,
    eventType: row.eventType,
    preferenceCount: row.preferenceCount,
    riskAcknowledgedAt: row.riskAcknowledgedAt?.toISOString() ?? null,
    snapshot: row.snapshot,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  }
}
