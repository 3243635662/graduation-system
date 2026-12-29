import type {
  CoordinationDecisionType,
  ManualAdjustmentItem,
  ManualAdjustmentStatus,
  SelectionExitRecordItem,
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
import { maxStudentsPerTeacher } from '../profiles/supervision.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import type {
  AdminAdjustmentDecisionBody,
  PartyDecisionBody,
  SaveCoordinationBody,
} from './selection.schema.js'

const NON_TERMINAL_ADJUSTMENT: ManualAdjustmentStatus[] = [
  'PROPOSED',
  'STUDENT_CONFIRMED',
  'TEACHER_CONFIRMED',
  'BOTH_CONFIRMED',
  'ADMIN_CONFIRMED',
]

type AdjustmentFull = Prisma.ManualAdjustmentGetPayload<{
  include: {
    toTopic: { include: { versions: true } }
    batchStudent: { include: { studentProfile: { include: { user: true } } } }
  }
}>

const ADJ_INCLUDE = {
  toTopic: { include: { versions: true } },
  batchStudent: { include: { studentProfile: { include: { user: true } } } },
} satisfies Prisma.ManualAdjustmentInclude

/**
 * 双向选择 P5：人工调剂三方确认、退出/排除审批与协调决定维护。
 * 所有状态变更与审计同事务；未发布前不写 StudentTopicAssignment。
 */
@Injectable()
export class SelectionCoordinationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listAdjustments(
    batchId: string,
    scope: OrganizationScope,
  ): Promise<ManualAdjustmentItem[]> {
    const rows = await this.prisma.manualAdjustment.findMany({
      where: {
        batchId,
        ...adjustmentScopeWhere(scope),
      },
      include: ADJ_INCLUDE,
      orderBy: [{ createdAt: 'desc' }],
    })
    return rows.map(toAdjustmentItem)
  }

  async listMyAdjustments(actorId: string): Promise<ManualAdjustmentItem[]> {
    const rows = await this.prisma.manualAdjustment.findMany({
      where: {
        OR: [
          { batchStudent: { studentProfile: { userId: actorId } } },
          { toTopic: { teacherProfile: { personnelProfile: { userId: actorId } } } },
        ],
      },
      include: ADJ_INCLUDE,
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    })
    return rows.map(toAdjustmentItem)
  }

  async proposeAdjustment(
    roundId: string,
    input: { batchStudentId: string; toTopicId: string; reason: string },
    actorId: string,
    scope: OrganizationScope,
  ): Promise<ManualAdjustmentItem> {
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的协调组织范围')
    if (!input.reason.trim()) throw new BadRequestException('调剂原因不能为空')

    const id = await this.prisma.$transaction(async (tx) => {
      const round = await this.lockRoundInTx(tx, roundId)
      this.assertRoundEditable(round, now())

      const bs = await tx.batchStudent.findFirst({
        where: {
          id: input.batchStudentId,
          batchId: round.batchId,
          status: 'ACTIVE',
          ...batchStudentScopeWhere(scope),
        },
        include: { studentProfile: { select: { classId: true } } },
      })
      if (!bs) throw new BadRequestException('学生不存在、非本批次有效学生或不在授权范围内')

      const part = await tx.selectionParticipation.findUnique({
        where: {
          batchId_roundId_batchStudentId: {
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId: bs.id,
          },
        },
        select: { mode: true, status: true },
      })
      if (!part || part.mode !== 'BIDIRECTIONAL' || part.status !== 'ACTIVE') {
        throw new BadRequestException('该学生不属于本轮双向选择参与范围')
      }

      const activeAdj = await tx.manualAdjustment.findFirst({
        where: {
          roundId: round.id,
          batchStudentId: bs.id,
          status: { in: NON_TERMINAL_ADJUSTMENT },
        },
        select: { id: true },
      })
      if (activeAdj) throw new ConflictException('该学生已有进行中的调剂方案，请先处理或终止')

      const topic = await tx.topic.findFirst({
        where: {
          id: input.toTopicId,
          batchId: round.batchId,
          status: 'PUBLISHED',
          publishedVersion: { not: null },
        },
      })
      if (!topic) throw new BadRequestException('目标课题不存在或未正式发布')

      const occupied = await tx.studentTopicAssignment.findFirst({
        where: { batchId: round.batchId, topicId: topic.id },
        select: { id: true },
      })
      if (occupied) throw new ConflictException('目标课题已分配给其它学生')

      await this.assertTeacherCapacityInTx(tx, topic.teacherProfileId, round.batchId)

      const created = await tx.manualAdjustment.create({
        data: {
          batchId: round.batchId,
          roundId: round.id,
          batchStudentId: bs.id,
          fromTopicId: null,
          toTopicId: topic.id,
          targetTeacherProfileId: topic.teacherProfileId,
          proposedById: actorId,
          proposedReason: input.reason.trim(),
        },
      })

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.adjustment.propose',
          targetType: 'MANUAL_ADJUSTMENT',
          targetId: created.id,
          scopeOrgUnitId: bs.studentProfile.classId,
          reason: input.reason.trim(),
          after: {
            batchId: round.batchId,
            roundId: round.id,
            toTopicId: topic.id,
            status: 'PROPOSED',
          },
        },
        tx,
      )

      return created.id
    })

    return this.getAdjustmentById(id)
  }

  async confirmMyAdjustment(
    adjustmentId: string,
    input: PartyDecisionBody,
    actorId: string,
  ): Promise<ManualAdjustmentItem> {
    const adj = await this.prisma.manualAdjustment.findUniqueOrThrow({
      where: { id: adjustmentId },
      include: { batchStudent: { include: { studentProfile: { select: { userId: true } } } } },
    })
    if (adj.batchStudent.studentProfile.userId === actorId) {
      return this.confirmAdjustmentByParty(adjustmentId, 'STUDENT', input, actorId)
    }
    return this.confirmAdjustmentByParty(adjustmentId, 'TEACHER', input, actorId)
  }

  async confirmAdjustmentByParty(
    adjustmentId: string,
    role: 'STUDENT' | 'TEACHER',
    input: PartyDecisionBody,
    actorId: string,
  ): Promise<ManualAdjustmentItem> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manual_adjustments WHERE id = ${adjustmentId} FOR UPDATE`
      const adj = await tx.manualAdjustment.findUnique({ where: { id: adjustmentId } })
      if (!adj) throw new NotFoundException('调剂方案不存在')

      const now = new Date()

      if (role === 'STUDENT') {
        const bs = await tx.batchStudent.findFirst({
          where: { id: adj.batchStudentId, studentProfile: { userId: actorId } },
          select: { studentProfile: { select: { classId: true } } },
        })
        if (!bs) throw new ForbiddenException('只能对涉及本人的调剂方案进行确认')

        if (input.decision === 'ACCEPT' && adj.studentConfirmedAt) return

        if (adj.status !== 'PROPOSED' && adj.status !== 'TEACHER_CONFIRMED') {
          throw new ConflictException('当前状态不允许学生确认该调剂方案')
        }

        const status =
          input.decision === 'ACCEPT'
            ? adj.teacherConfirmedAt
              ? 'BOTH_CONFIRMED'
              : 'STUDENT_CONFIRMED'
            : 'REJECTED'

        await tx.manualAdjustment.update({
          where: { id: adj.id },
          data: {
            status,
            studentConfirmedAt: input.decision === 'ACCEPT' ? now : null,
            rejectReason: input.decision === 'REJECT' ? (input.reason ?? null) : null,
          },
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.adjustment.student_confirm',
            targetType: 'MANUAL_ADJUSTMENT',
            targetId: adj.id,
            scopeOrgUnitId: bs.studentProfile.classId,
            reason: input.reason ?? null,
            after: { decision: input.decision, status },
          },
          tx,
        )
      } else {
        const teacher = await tx.teacherProfile.findFirst({
          where: { id: adj.targetTeacherProfileId, personnelProfile: { userId: actorId } },
          select: { id: true, personnelProfile: { select: { primaryOrganizationUnitId: true } } },
        })
        if (!teacher) throw new ForbiddenException('只能由目标指导教师本人确认该调剂方案')

        if (input.decision === 'ACCEPT' && adj.teacherConfirmedAt) return

        if (adj.status !== 'PROPOSED' && adj.status !== 'STUDENT_CONFIRMED') {
          throw new ConflictException('当前状态不允许教师确认该调剂方案')
        }

        const status =
          input.decision === 'ACCEPT'
            ? adj.studentConfirmedAt
              ? 'BOTH_CONFIRMED'
              : 'TEACHER_CONFIRMED'
            : 'REJECTED'

        await tx.manualAdjustment.update({
          where: { id: adj.id },
          data: {
            status,
            teacherConfirmedAt: input.decision === 'ACCEPT' ? now : null,
            rejectReason: input.decision === 'REJECT' ? (input.reason ?? null) : null,
          },
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.adjustment.teacher_confirm',
            targetType: 'MANUAL_ADJUSTMENT',
            targetId: adj.id,
            scopeOrgUnitId: teacher.personnelProfile.primaryOrganizationUnitId,
            reason: input.reason ?? null,
            after: { decision: input.decision, status },
          },
          tx,
        )
      }
    })

    return this.getAdjustmentById(adjustmentId)
  }

  async adminDecideAdjustment(
    adjustmentId: string,
    input: AdminAdjustmentDecisionBody,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<ManualAdjustmentItem> {
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的调剂审批组织范围')

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manual_adjustments WHERE id = ${adjustmentId} FOR UPDATE`
      const adj = await tx.manualAdjustment.findUnique({ where: { id: adjustmentId } })
      if (!adj) throw new NotFoundException('调剂方案不存在')

      const round = await this.lockRoundInTx(tx, adj.roundId)
      this.assertRoundEditable(round, new Date())

      const bs = await tx.batchStudent.findUniqueOrThrow({
        where: { id: adj.batchStudentId },
        select: { studentProfile: { select: { classId: true } } },
      })
      if (
        scope.kind === 'SUBTREE' &&
        (!bs.studentProfile.classId || !scope.orgUnitIds.includes(bs.studentProfile.classId))
      ) {
        throw organizationForbidden('该学生不在授权组织范围内')
      }

      const now = new Date()

      if (input.decision === 'CONFIRM') {
        // 规则 7 硬约束：学生与目标教师均确认后，管理员才可最终确认
        if (adj.status !== 'BOTH_CONFIRMED' && adj.status !== 'ADMIN_CONFIRMED') {
          throw new ConflictException('缺少学生或目标教师确认，管理员不能单方面确认调剂')
        }
        if (!adj.studentConfirmedAt || !adj.teacherConfirmedAt) {
          throw new ConflictException('缺少双方确认时间戳，管理员不能强制确认')
        }

        await this.assertTeacherCapacityInTx(tx, adj.targetTeacherProfileId, round.batchId)

        await tx.manualAdjustment.update({
          where: { id: adj.id },
          data: {
            status: 'ADMIN_CONFIRMED',
            adminConfirmedAt: adj.adminConfirmedAt ?? now,
            adminConfirmedById: actorId,
          },
        })

        await this.upsertDecision(tx, {
          batchId: round.batchId,
          roundId: round.id,
          batchStudentId: adj.batchStudentId,
          decisionType: 'MANUAL_ASSIGN',
          topicId: adj.toTopicId,
          resolutionRefId: adj.id,
          reason: input.reason ?? '人工调剂三方确认后管理员确认',
          decidedById: actorId,
          decidedAt: now,
        })
      } else {
        if (adj.status === 'REJECTED' || adj.status === 'CANCELLED') {
          throw new ConflictException('该调剂单已终结')
        }

        await tx.manualAdjustment.update({
          where: { id: adj.id },
          data: { status: 'REJECTED', rejectReason: input.reason ?? null },
        })
        await tx.selectionCoordinationDecision.deleteMany({
          where: {
            roundId: round.id,
            batchStudentId: adj.batchStudentId,
            decisionType: 'MANUAL_ASSIGN',
            resolutionRefId: adj.id,
          },
        })
      }

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.adjustment.admin_confirm',
          targetType: 'MANUAL_ADJUSTMENT',
          targetId: adj.id,
          scopeOrgUnitId: bs.studentProfile.classId,
          reason: input.reason ?? null,
          after: { decision: input.decision, batchId: round.batchId },
        },
        tx,
      )
    })

    return this.getAdjustmentById(adjustmentId)
  }

  // ---------------------------------------------------------------------------
  // 退出 / 排除审批
  // ---------------------------------------------------------------------------

  async proposeMyExit(
    roundId: string,
    reason: string,
    actorId: string,
  ): Promise<SelectionExitRecordItem> {
    const exitId = await this.prisma.$transaction(async (tx) => {
      const round = await this.lockRoundInTx(tx, roundId)
      this.assertRoundEditable(round, new Date())

      const bs = await tx.batchStudent.findFirst({
        where: { batchId: round.batchId, studentProfile: { userId: actorId }, status: 'ACTIVE' },
        select: { id: true, studentProfile: { select: { classId: true } } },
      })
      if (!bs) throw new ForbiddenException('你不是该批次有效学生')

      return this.upsertExit(tx, {
        batchId: round.batchId,
        roundId: round.id,
        batchStudentId: bs.id,
        exitType: 'STUDENT_WITHDRAW',
        reason,
        requestedById: actorId,
        classId: bs.studentProfile.classId,
      })
    })

    const row = await this.prisma.selectionExitRecord.findUniqueOrThrow({
      where: { id: exitId },
      include: { batchStudent: { include: { studentProfile: { include: { user: true } } } } },
    })
    return toExitItem(row)
  }

  async proposeExitByAdmin(
    roundId: string,
    input: {
      batchStudentId: string
      exitType: 'STUDENT_WITHDRAW' | 'ADMIN_EXCLUDE'
      reason: string
    },
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionExitRecordItem> {
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的退出审批组织范围')

    const exitId = await this.prisma.$transaction(async (tx) => {
      const round = await this.lockRoundInTx(tx, roundId)
      this.assertRoundEditable(round, new Date())

      const bs = await tx.batchStudent.findFirst({
        where: {
          id: input.batchStudentId,
          batchId: round.batchId,
          status: 'ACTIVE',
          ...batchStudentScopeWhere(scope),
        },
        select: { id: true, studentProfile: { select: { classId: true } } },
      })
      if (!bs) throw new BadRequestException('学生不存在、非本批次学生或不在授权范围内')

      return this.upsertExit(tx, {
        batchId: round.batchId,
        roundId: round.id,
        batchStudentId: bs.id,
        exitType: input.exitType,
        reason: input.reason.trim(),
        requestedById: actorId,
        classId: bs.studentProfile.classId,
      })
    })

    const row = await this.prisma.selectionExitRecord.findUniqueOrThrow({
      where: { id: exitId },
      include: { batchStudent: { include: { studentProfile: { include: { user: true } } } } },
    })
    return toExitItem(row)
  }

  async decideExit(
    exitId: string,
    input: { decision: 'APPROVE' | 'REJECT'; reason?: string },
    actorId: string,
    scope: OrganizationScope,
  ): Promise<SelectionExitRecordItem> {
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的退出审批组织范围')

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM selection_exit_records WHERE id = ${exitId} FOR UPDATE`
      const record = await tx.selectionExitRecord.findUnique({ where: { id: exitId } })
      if (!record) throw new NotFoundException('退出/排除申请不存在')

      const round = await this.lockRoundInTx(tx, record.roundId)
      this.assertRoundEditable(round, new Date())

      const bs = await tx.batchStudent.findUniqueOrThrow({
        where: { id: record.batchStudentId },
        include: { studentProfile: { select: { classId: true } } },
      })
      if (
        scope.kind === 'SUBTREE' &&
        (!bs.studentProfile.classId || !scope.orgUnitIds.includes(bs.studentProfile.classId))
      ) {
        throw organizationForbidden('该学生不在授权组织范围内')
      }

      if (record.status !== 'PENDING') throw new ConflictException('该申请已被处理')

      const now = new Date()
      if (input.decision === 'APPROVE') {
        await tx.selectionExitRecord.update({
          where: { id: record.id },
          data: { status: 'APPROVED', approvedAt: now, approvedById: actorId },
        })

        // 取消该学生未终结的调剂单，避免与退出冲突
        await tx.manualAdjustment.updateMany({
          where: {
            roundId: round.id,
            batchStudentId: record.batchStudentId,
            status: { in: NON_TERMINAL_ADJUSTMENT },
          },
          data: { status: 'CANCELLED', rejectReason: '学生已批准退出/排除' },
        })

        await this.upsertDecision(tx, {
          batchId: round.batchId,
          roundId: round.id,
          batchStudentId: record.batchStudentId,
          decisionType: 'EXIT_CONFIRMED',
          topicId: null,
          resolutionRefId: record.id,
          reason: record.reason,
          decidedById: actorId,
          decidedAt: now,
        })
      } else {
        await tx.selectionExitRecord.update({
          where: { id: record.id },
          data: { status: 'REJECTED' },
        })
      }

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.exit.approve',
          targetType: 'SELECTION_EXIT_RECORD',
          targetId: record.id,
          scopeOrgUnitId: bs.studentProfile.classId,
          reason: input.reason ?? record.reason,
          after: { decision: input.decision, batchId: round.batchId },
        },
        tx,
      )
    })

    const record = await this.prisma.selectionExitRecord.findUniqueOrThrow({
      where: { id: exitId },
      include: {
        batchStudent: { include: { studentProfile: { include: { user: true } } } },
      },
    })
    return toExitItem(record)
  }

  async listExits(roundId: string, scope?: OrganizationScope): Promise<SelectionExitRecordItem[]>
  async listExits(roundId: string, scope?: OrganizationScope): Promise<SelectionExitRecordItem[]> {
    const rows = await this.prisma.selectionExitRecord.findMany({
      where: {
        roundId,
        ...(scope && scope.kind === 'SUBTREE'
          ? { batchStudent: { studentProfile: { classId: { in: scope.orgUnitIds } } } }
          : {}),
      },
      include: {
        batchStudent: { include: { studentProfile: { include: { user: true } } } },
      },
      orderBy: [{ createdAt: 'desc' }],
    })
    return rows.map(toExitItem)
  }

  // ---------------------------------------------------------------------------
  // 协调决定
  // ---------------------------------------------------------------------------

  async saveDecisions(
    roundId: string,
    input: SaveCoordinationBody,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<void> {
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的协调组织范围')

    await this.prisma.$transaction(async (tx) => {
      const round = await this.lockRoundInTx(tx, roundId)
      this.assertRoundEditable(round, new Date())

      const latestRun = await tx.selectionMatchRun.findFirst({
        where: { roundId: round.id, status: 'SUCCEEDED' },
        orderBy: { runNo: 'desc' },
      })
      const matchResults = latestRun
        ? await tx.selectionMatchResult.findMany({ where: { runId: latestRun.id } })
        : []
      const resultByStudent = new Map(matchResults.map((r) => [r.batchStudentId, r]))

      const now = new Date()

      for (const item of input.items) {
        const bs = await tx.batchStudent.findFirst({
          where: {
            id: item.batchStudentId,
            batchId: round.batchId,
            status: 'ACTIVE',
            ...batchStudentScopeWhere(scope),
          },
        })
        if (!bs) throw new BadRequestException('存在不在授权范围内的学生')

        if (item.decisionType === 'ADOPT_MATCH') {
          const match = resultByStudent.get(bs.id)
          if (!match || match.outcome !== 'MATCHED' || !match.topicId) {
            throw new ConflictException('该学生当前无匹配建议可供采纳；如需指定课题请走人工调剂')
          }
          await this.upsertDecision(tx, {
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId: bs.id,
            decisionType: 'ADOPT_MATCH',
            topicId: match.topicId,
            resolutionRefId: latestRun!.id,
            reason: item.reason ?? null,
            decidedById: actorId,
            decidedAt: now,
          })
        } else if (item.decisionType === 'MANUAL_ASSIGN') {
          const adj = item.resolutionRefId
            ? await tx.manualAdjustment.findFirst({
                where: {
                  id: item.resolutionRefId,
                  roundId: round.id,
                  batchStudentId: bs.id,
                },
              })
            : null
          if (!adj || adj.status !== 'ADMIN_CONFIRMED') {
            throw new ConflictException('MANUAL_ASSIGN 必须引用 ADMIN_CONFIRMED 的人工调剂单')
          }
          await this.upsertDecision(tx, {
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId: bs.id,
            decisionType: 'MANUAL_ASSIGN',
            topicId: adj.toTopicId,
            resolutionRefId: adj.id,
            reason: item.reason ?? null,
            decidedById: actorId,
            decidedAt: now,
          })
        } else {
          const exit = await tx.selectionExitRecord.findUnique({
            where: {
              batchId_roundId_batchStudentId: {
                batchId: round.batchId,
                roundId: round.id,
                batchStudentId: bs.id,
              },
            },
          })
          if (!exit || exit.status !== 'APPROVED') {
            throw new ConflictException('EXIT_CONFIRMED 必须引用已批准（APPROVED）的退出记录')
          }
          await this.upsertDecision(tx, {
            batchId: round.batchId,
            roundId: round.id,
            batchStudentId: bs.id,
            decisionType: 'EXIT_CONFIRMED',
            topicId: null,
            resolutionRefId: exit.id,
            reason: item.reason ?? exit.reason,
            decidedById: actorId,
            decidedAt: now,
          })
        }
      }

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.coordination.save',
          targetType: 'SELECTION_ROUND',
          targetId: round.id,
          after: { batchId: round.batchId, savedCount: input.items.length },
        },
        tx,
      )
    })
  }

  // ---------------------------------------------------------------------------
  // 内部
  // ---------------------------------------------------------------------------

  private assertRoundEditable(
    round: { publishedAt: Date | null; teacherEndAt: Date },
    at: Date,
  ): void {
    if (round.publishedAt) throw new ConflictException('本轮结果已发布，不能再调整协调数据')
    if (at < round.teacherEndAt)
      throw new ConflictException('教师拟接收阶段尚未截止，暂不能进入院系协调')
  }

  private async lockRoundInTx(tx: Prisma.TransactionClient, roundId: string) {
    await tx.$queryRaw`SELECT id FROM selection_rounds WHERE id = ${roundId} FOR UPDATE`
    const round = await tx.selectionRound.findUnique({ where: { id: roundId } })
    if (!round) throw new NotFoundException('选择轮次不存在')
    return round
  }

  private async assertTeacherCapacityInTx(
    tx: Prisma.TransactionClient,
    teacherProfileId: string,
    batchId: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM teacher_profiles WHERE id = ${teacherProfileId} FOR UPDATE`
    const rows = await tx.$queryRaw<Array<{ count: number | bigint }>>`
      SELECT COUNT(*) AS count FROM supervision_assignments
      WHERE teacher_profile_id = ${teacherProfileId} AND batch_id = ${batchId}
      FOR UPDATE
    `
    const count = Number(rows[0]?.count ?? 0)
    if (count >= maxStudentsPerTeacher()) {
      throw new ConflictException('目标指导教师本批次指导人数已达上限')
    }
  }

  private async upsertDecision(
    tx: Prisma.TransactionClient,
    data: {
      batchId: string
      roundId: string
      batchStudentId: string
      decisionType: CoordinationDecisionType
      topicId: string | null
      resolutionRefId: string | null
      reason: string | null
      decidedById: string
      decidedAt: Date
    },
  ): Promise<void> {
    await tx.selectionCoordinationDecision.upsert({
      where: {
        batchId_roundId_batchStudentId: {
          batchId: data.batchId,
          roundId: data.roundId,
          batchStudentId: data.batchStudentId,
        },
      },
      create: data,
      update: {
        decisionType: data.decisionType,
        topicId: data.topicId,
        resolutionRefId: data.resolutionRefId,
        reason: data.reason,
        decidedById: data.decidedById,
        decidedAt: data.decidedAt,
      },
    })
  }

  private async upsertExit(
    tx: Prisma.TransactionClient,
    data: {
      batchId: string
      roundId: string
      batchStudentId: string
      exitType: 'STUDENT_WITHDRAW' | 'ADMIN_EXCLUDE'
      reason: string
      requestedById: string
      classId: string | null
    },
  ): Promise<string> {
    if (!data.reason.trim()) throw new BadRequestException('退出原因不能为空')

    const existing = await tx.selectionExitRecord.findUnique({
      where: {
        batchId_roundId_batchStudentId: {
          batchId: data.batchId,
          roundId: data.roundId,
          batchStudentId: data.batchStudentId,
        },
      },
    })
    if (existing && (existing.status === 'APPROVED' || existing.status === 'PENDING')) {
      throw new ConflictException('该学生已有待处理或已批准的退出/排除申请')
    }

    const saved = await tx.selectionExitRecord.upsert({
      where: {
        batchId_roundId_batchStudentId: {
          batchId: data.batchId,
          roundId: data.roundId,
          batchStudentId: data.batchStudentId,
        },
      },
      create: {
        batchId: data.batchId,
        roundId: data.roundId,
        batchStudentId: data.batchStudentId,
        exitType: data.exitType,
        status: 'PENDING',
        reason: data.reason.trim(),
        requestedById: data.requestedById,
      },
      update: {
        exitType: data.exitType,
        status: 'PENDING',
        reason: data.reason.trim(),
        requestedById: data.requestedById,
        approvedAt: null,
        approvedById: null,
      },
    })

    await this.audit.record(
      {
        actor: { type: 'USER', userId: data.requestedById },
        action: 'selection.exit.propose',
        targetType: 'SELECTION_EXIT_RECORD',
        targetId: saved.id,
        scopeOrgUnitId: data.classId,
        reason: data.reason.trim(),
        after: { batchId: data.batchId, exitType: data.exitType, status: 'PENDING' },
      },
      tx,
    )

    return saved.id
  }

  private async getAdjustmentById(id: string): Promise<ManualAdjustmentItem> {
    const row = await this.prisma.manualAdjustment.findUniqueOrThrow({
      where: { id },
      include: ADJ_INCLUDE,
    })
    return toAdjustmentItem(row)
  }
}

function now(): Date {
  return new Date()
}

function toAdjustmentItem(row: AdjustmentFull): ManualAdjustmentItem {
  const versionRow = row.toTopic.versions.find((v) => v.version === row.toTopic.publishedVersion)
  return {
    id: row.id,
    batchStudentId: row.batchStudentId,
    studentNo: row.batchStudent.studentProfile.studentNo,
    studentName:
      row.batchStudent.studentProfile.user?.realName ?? row.batchStudent.studentProfile.name,
    toTopicId: row.toTopicId,
    topicCode: row.toTopic.code,
    topicTitle: versionRow?.title ?? '',
    targetTeacherProfileId: row.targetTeacherProfileId,
    status: row.status,
    proposedReason: row.proposedReason,
    studentConfirmedAt: row.studentConfirmedAt?.toISOString() ?? null,
    teacherConfirmedAt: row.teacherConfirmedAt?.toISOString() ?? null,
    adminConfirmedAt: row.adminConfirmedAt?.toISOString() ?? null,
    rejectReason: row.rejectReason,
    createdAt: row.createdAt.toISOString(),
  }
}

function toExitItem(row: {
  id: string
  batchStudentId: string
  exitType: 'STUDENT_WITHDRAW' | 'ADMIN_EXCLUDE'
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  reason: string
  approvedAt: Date | null
  createdAt: Date
  batchStudent: {
    studentProfile: { studentNo: string; name: string; user: { realName: string } | null }
  }
}): SelectionExitRecordItem {
  return {
    id: row.id,
    batchStudentId: row.batchStudentId,
    studentNo: row.batchStudent.studentProfile.studentNo,
    realName:
      row.batchStudent.studentProfile.user?.realName ?? row.batchStudent.studentProfile.name,
    exitType: row.exitType,
    status: row.status,
    reason: row.reason,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

function adjustmentScopeWhere(scope: OrganizationScope): Prisma.ManualAdjustmentWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的协调组织范围')
  return { batchStudent: { studentProfile: { classId: { in: scope.orgUnitIds } } } }
}

function batchStudentScopeWhere(scope: OrganizationScope): Prisma.BatchStudentWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的协调组织范围')
  return { studentProfile: { classId: { in: scope.orgUnitIds } } }
}
