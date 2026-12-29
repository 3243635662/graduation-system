import type { PublishBlocker, PublishPreview, PublishResult } from '@graduation/shared'
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import { Prisma } from '../../../generated/prisma/client.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { maxStudentsPerTeacher, SupervisionService } from '../profiles/supervision.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'

interface AssignItem {
  batchStudentId: string
  studentProfileId: string
  classId: string | null
  studentNo: string
  realName: string
  topicId: string
  teacherProfileId: string
  source: 'SELECTION' | 'MANUAL_ADJUSTMENT'
  decisionId: string
}

interface PlanResult {
  participants: Array<{ id: string; classId: string | null }>
  assignItems: AssignItem[]
  exitedItems: Array<{
    batchStudentId: string
    studentNo: string
    realName: string
    decisionId: string
  }>
  blockers: PublishBlocker[]
}

function batchScopeWhere(scope: OrganizationScope): Prisma.GraduationBatchWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的发布组织范围')
  return {
    students: { some: { studentProfile: { classId: { in: scope.orgUnitIds } } } },
  }
}

/**
 * 双向选择 P5：批次统一发布与统一正式分配写入口。
 *
 * - 发布门禁逐人校验每位参与学生具有合法终态决定，缺项以 blockers 拒绝；
 * - 单事务内创建 StudentTopicAssignment 并调用 SupervisionService.assign 建立指导关系；
 * - 教师行锁 + 当前读保证不突破教师指导人数上限；uk_sta_batch_* 保证一人一题一课题；
 * - 重复发布幂等返回既有发布结果。
 */
@Injectable()
export class SelectionPublishService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly supervision: SupervisionService,
    private readonly audit: AuditService,
  ) {}

  async previewPublish(roundId: string, scope: OrganizationScope): Promise<PublishPreview> {
    const round = await this.prisma.selectionRound.findFirst({
      where: { id: roundId, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
    })
    if (!round) throw new NotFoundException('选择轮次不存在或不在授权范围内')

    const plan = await this.computePlan(this.prisma, round)
    // 预览仅展示当前管理员授权范围内的阻塞项，避免泄露其它院系学生
    const blockers =
      scope.kind === 'SUBTREE'
        ? plan.blockers.filter((b) => {
            const p = plan.participants.find((pt) => pt.id === b.batchStudentId)
            return p && p.classId && scope.orgUnitIds.includes(p.classId)
          })
        : plan.blockers

    return {
      totalParticipants: plan.participants.length,
      readyCount: plan.participants.length - plan.blockers.length,
      blockers,
      canPublish: plan.blockers.length === 0,
    }
  }

  async publishRound(
    roundId: string,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<PublishResult> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM selection_rounds WHERE id = ${roundId} FOR UPDATE`
        const round = await tx.selectionRound.findUniqueOrThrow({ where: { id: roundId } })

        if (round.publishedAt !== null) {
          // 重复发布幂等：返回既有发布结果，不重复写正式分配或指导关系
          const assignedCount = await tx.studentTopicAssignment.count({ where: { roundId } })
          const exitedCount = await tx.selectionCoordinationDecision.count({
            where: { roundId, decisionType: 'EXIT_CONFIRMED' },
          })
          return {
            roundId: round.id,
            publishedAt: round.publishedAt.toISOString(),
            assignedCount,
            exitedCount,
          }
        }

        if (new Date() < round.teacherEndAt) {
          throw new ConflictException('教师拟接收阶段尚未截止，不能发布')
        }

        // 校验轮次属于当前管理员组织范围（并通过下述全员范围校验）
        const accessible = await tx.selectionRound.count({
          where: { id: roundId, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
        })
        if (accessible === 0) throw new ForbiddenException('该轮次不在您的授权组织范围内')

        const plan = await this.computePlan(tx, round)

        // 统一发布必须覆盖本轮全部参与者，管理员组织范围须完整覆盖
        if (scope.kind === 'SUBTREE') {
          const allInScope = plan.participants.every(
            (p) => p.classId && scope.orgUnitIds.includes(p.classId),
          )
          if (!allInScope) {
            throw new ForbiddenException(
              '存在不在您授权组织范围内的参与学生，请联系学校管理员统一发布',
            )
          }
        }

        if (plan.blockers.length > 0) {
          throw new ConflictException({
            code: 40900,
            data: { blockers: plan.blockers },
            message: `存在 ${plan.blockers.length} 名未完成处理的学生，无法统一发布`,
          })
        }

        const now = new Date()
        const teacherIds = [...new Set(plan.assignItems.map((i) => i.teacherProfileId))].toSorted()

        // 按升序锁定涉及的教师行，串行化与手工指导关系的并发写入
        if (teacherIds.length > 0) {
          await tx.$queryRaw`
            SELECT id FROM teacher_profiles WHERE id IN (${Prisma.join(teacherIds)}) ORDER BY id FOR UPDATE
          `
        }

        // 先校验教师容量汇总（当前读）
        const teacherNewCounts = new Map<string, number>()
        for (const item of plan.assignItems) {
          teacherNewCounts.set(
            item.teacherProfileId,
            (teacherNewCounts.get(item.teacherProfileId) ?? 0) + 1,
          )
        }
        for (const [teacherId, added] of teacherNewCounts) {
          const rows = await tx.$queryRaw<Array<{ count: number | bigint }>>`
            SELECT COUNT(*) AS count FROM supervision_assignments
            WHERE teacher_profile_id = ${teacherId} AND batch_id = ${round.batchId}
            FOR UPDATE
          `
          const existingCount = Number(rows[0]?.count ?? 0)
          if (existingCount + added > maxStudentsPerTeacher()) {
            throw new ConflictException({
              code: 40900,
              data: {
                blockers: [
                  {
                    batchStudentId: '',
                    studentNo: '',
                    realName: '',
                    reason: `教师 ${teacherId} 指导人数将超上限`,
                  },
                ],
              },
              message: '目标教师指导人数已达上限，无法统一发布',
            })
          }
        }

        for (const item of plan.assignItems) {
          // 调用统一指导关系入口：写 SupervisionAssignment、历史与审计
          await this.supervision.assign(
            {
              studentProfileId: item.studentProfileId,
              teacherProfileId: item.teacherProfileId,
              batchId: round.batchId,
              isPrimary: true,
              source: 'BIDIRECTIONAL',
            },
            actorId,
            tx,
          )

          const created = await tx.studentTopicAssignment.create({
            data: {
              batchId: round.batchId,
              roundId: round.id,
              batchStudentId: item.batchStudentId,
              studentProfileId: item.studentProfileId,
              topicId: item.topicId,
              teacherProfileId: item.teacherProfileId,
              source: item.source,
              publishedById: actorId,
              effectiveAt: now,
            },
          })

          await this.audit.record(
            {
              actor: { type: 'USER', userId: actorId },
              action: 'selection.assignment.publish',
              targetType: 'STUDENT_TOPIC_ASSIGNMENT',
              targetId: created.id,
              scopeOrgUnitId: item.classId,
              after: {
                batchId: round.batchId,
                roundId: round.id,
                topicId: item.topicId,
                source: item.source,
              },
            },
            tx,
          )
        }

        await tx.selectionRound.updateMany({
          where: { id: round.id, publishedAt: null },
          data: { publishedAt: now },
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.round.publish',
            targetType: 'SELECTION_ROUND',
            targetId: round.id,
            after: {
              batchId: round.batchId,
              roundId: round.id,
              assignedCount: plan.assignItems.length,
              exitedCount: plan.exitedItems.length,
            },
          },
          tx,
        )

        return {
          roundId: round.id,
          publishedAt: now.toISOString(),
          assignedCount: plan.assignItems.length,
          exitedCount: plan.exitedItems.length,
        }
      },
      { maxWait: 15_000, timeout: 60_000 },
    )
  }

  private async computePlan(
    client: Prisma.TransactionClient | PrismaService,
    round: { id: string; batchId: string },
  ): Promise<PlanResult> {
    const participations = await client.selectionParticipation.findMany({
      where: { batchId: round.batchId, roundId: round.id, mode: 'BIDIRECTIONAL', status: 'ACTIVE' },
      orderBy: { batchStudentId: 'asc' },
      include: {
        batchStudent: {
          include: {
            studentProfile: {
              include: { user: { select: { realName: true } }, class: { select: { name: true } } },
            },
          },
        },
      },
    })

    const decisions = await client.selectionCoordinationDecision.findMany({
      where: { roundId: round.id },
    })
    const decisionByStudent = new Map(decisions.map((d) => [d.batchStudentId, d]))

    const latestRun = await client.selectionMatchRun.findFirst({
      where: { roundId: round.id, status: 'SUCCEEDED' },
      orderBy: { runNo: 'desc' },
    })
    const matchResults = latestRun
      ? await client.selectionMatchResult.findMany({ where: { runId: latestRun.id } })
      : []
    const matchByStudent = new Map(matchResults.map((r) => [r.batchStudentId, r]))

    const topics = await client.topic.findMany({
      where: { batchId: round.batchId },
      select: { id: true, status: true, publishedVersion: true, teacherProfileId: true },
    })
    const topicById = new Map(topics.map((t) => [t.id, t]))

    const assignItems: AssignItem[] = []
    const exitedItems: PlanResult['exitedItems'] = []
    const blockers: PublishBlocker[] = []

    for (const part of participations) {
      const bs = part.batchStudent
      const profile = bs.studentProfile
      const realName = profile.user?.realName ?? profile.name
      const base = {
        batchStudentId: bs.id,
        studentNo: profile.studentNo,
        realName,
      }

      const decision = decisionByStudent.get(bs.id)
      if (!decision) {
        blockers.push({ ...base, reason: '尚无协调终态决定（未采纳匹配、未完成调剂或退出审批）' })
        continue
      }

      if (decision.decisionType === 'ADOPT_MATCH') {
        const match =
          latestRun && decision.resolutionRefId === latestRun.id ? matchByStudent.get(bs.id) : null
        if (
          !match ||
          match.outcome !== 'MATCHED' ||
          !match.topicId ||
          match.topicId !== decision.topicId
        ) {
          blockers.push({ ...base, reason: '采纳的决定与最新有效匹配建议不一致' })
          continue
        }
        const topic = topicById.get(match.topicId)
        if (!topic || topic.status !== 'PUBLISHED' || topic.publishedVersion === null) {
          blockers.push({ ...base, reason: '目标课题未正式发布或不可用' })
          continue
        }
        assignItems.push({
          ...base,
          studentProfileId: profile.id,
          classId: profile.classId,
          topicId: topic.id,
          teacherProfileId: topic.teacherProfileId,
          source: 'SELECTION',
          decisionId: decision.id,
        })
      } else if (decision.decisionType === 'MANUAL_ASSIGN') {
        const adj = decision.resolutionRefId
          ? await client.manualAdjustment.findUnique({ where: { id: decision.resolutionRefId } })
          : null
        if (
          !adj ||
          adj.status !== 'ADMIN_CONFIRMED' ||
          !adj.studentConfirmedAt ||
          !adj.teacherConfirmedAt ||
          adj.toTopicId !== decision.topicId
        ) {
          blockers.push({ ...base, reason: '人工调剂缺少三方确认或管理员最终确认' })
          continue
        }
        const topic = topicById.get(adj.toTopicId)
        if (!topic || topic.status !== 'PUBLISHED' || topic.publishedVersion === null) {
          blockers.push({ ...base, reason: '调剂目标课题未正式发布或不可用' })
          continue
        }
        assignItems.push({
          ...base,
          studentProfileId: profile.id,
          classId: profile.classId,
          topicId: topic.id,
          teacherProfileId: topic.teacherProfileId,
          source: 'MANUAL_ADJUSTMENT',
          decisionId: decision.id,
        })
      } else {
        const exit = decision.resolutionRefId
          ? await client.selectionExitRecord.findUnique({ where: { id: decision.resolutionRefId } })
          : null
        if (!exit || exit.status !== 'APPROVED' || exit.batchStudentId !== bs.id) {
          blockers.push({ ...base, reason: '退出/排除决定缺少已批准的退出记录' })
          continue
        }
        exitedItems.push({ ...base, decisionId: decision.id })
      }
    }

    // 目标课题唯一性检查（一课题一人）
    const topicCounts = new Map<string, number>()
    for (const item of assignItems)
      topicCounts.set(item.topicId, (topicCounts.get(item.topicId) ?? 0) + 1)
    for (const item of assignItems) {
      if ((topicCounts.get(item.topicId) ?? 0) > 1) {
        blockers.push({
          batchStudentId: item.batchStudentId,
          studentNo: item.studentNo,
          realName: item.realName,
          reason: `目标课题 ${item.topicId} 被重复指定给多名学生`,
        })
      }
    }

    return {
      participants: participations.map((p) => ({
        id: p.batchStudentId,
        classId: p.batchStudent.studentProfile.classId,
      })),
      assignItems,
      exitedItems,
      blockers,
    }
  }
}
