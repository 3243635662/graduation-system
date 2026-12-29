import { createHash } from 'node:crypto'

import type {
  MatchOverview,
  MatchResultItem,
  MatchRunSummary,
  MatchStatisticsDto,
} from '@graduation/shared'
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'

import type { Prisma } from '../../../generated/prisma/client.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { maxStudentsPerTeacher } from '../profiles/supervision.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import {
  matchStudents,
  MATCH_ALGORITHM_VERSION,
  type MatchInputSnapshot,
} from './selection-matching.js'

function batchScopeWhere(scope: OrganizationScope): Prisma.GraduationBatchWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的匹配组织范围')
  return {
    students: { some: { studentProfile: { classId: { in: scope.orgUnitIds } } } },
  }
}

/** 稳定 JSON（键排序），用于生成可复现的 inputHash */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).toSorted()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

/**
 * 双向选择 P4：运行稳定匹配建议并保存完整输入/输出快照。
 * 仅生成建议，不写入 StudentTopicAssignment 或 SupervisionAssignment。
 */
@Injectable()
export class SelectionMatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async runMatch(
    roundId: string,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<MatchRunSummary> {
    const existingRound = await this.prisma.selectionRound.findFirst({
      where: { id: roundId, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
      select: { id: true, batchId: true, teacherEndAt: true },
    })
    if (!existingRound) throw new NotFoundException('选择轮次不存在或不在授权组织范围内')

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM selection_rounds WHERE id = ${roundId} FOR UPDATE`
        const round = await tx.selectionRound.findUniqueOrThrow({ where: { id: roundId } })

        const now = new Date()
        if (now < round.teacherEndAt) {
          throw new ConflictException('教师拟接收阶段尚未截止，不能运行匹配')
        }

        // 仅读取双向选择参与者
        const participations = await tx.selectionParticipation.findMany({
          where: { batchId: round.batchId, roundId, mode: 'BIDIRECTIONAL', status: 'ACTIVE' },
          select: { batchStudentId: true },
          orderBy: { batchStudentId: 'asc' },
        })
        const participantIds = new Set(participations.map((p) => p.batchStudentId))

        const preferences = await tx.studentPreference.findMany({
          where: {
            roundId,
            batchStudentId: { in: [...participantIds] },
            status: { in: ['SUBMITTED', 'LOCKED'] },
          },
          include: { items: { orderBy: { priority: 'asc' } } },
        })
        const preferenceByStudent = new Map(
          preferences.map((p) => [
            p.batchStudentId,
            p.items.map((item) => ({ priority: item.priority, topicId: item.topicId })),
          ]),
        )

        const topics = await tx.topic.findMany({
          where: { batchId: round.batchId },
          select: {
            id: true,
            code: true,
            teacherProfileId: true,
            status: true,
            publishedVersion: true,
          },
          orderBy: { id: 'asc' },
        })

        const shortlists = await tx.teacherShortlist.findMany({
          where: { roundId },
          include: { items: { orderBy: { rank: 'asc' } } },
          orderBy: { topicId: 'asc' },
        })

        const topicPriorities = await tx.teacherTopicPriority.findMany({
          where: { roundId },
          select: { topicId: true, priority: true },
        })
        const topicPriorityMap: Record<string, number> = {}
        for (const item of topicPriorities) topicPriorityMap[item.topicId] = item.priority

        const teacherIds = [...new Set(topics.map((t) => t.teacherProfileId))].toSorted()
        const existingGroups = teacherIds.length
          ? await tx.supervisionAssignment.groupBy({
              by: ['teacherProfileId'],
              where: { batchId: round.batchId, teacherProfileId: { in: teacherIds } },
              _count: { _all: true },
            })
          : []
        const existingSupervisionCountByTeacher: Record<string, number> = {}
        for (const group of existingGroups) {
          existingSupervisionCountByTeacher[group.teacherProfileId] = group._count._all
        }

        const students = [...participantIds].toSorted().map((batchStudentId) => ({
          batchStudentId,
          preferences: preferenceByStudent.get(batchStudentId) ?? [],
        }))

        const inputSnapshot: MatchInputSnapshot = {
          algorithmVersion: MATCH_ALGORITHM_VERSION,
          capacityLimit: maxStudentsPerTeacher(),
          roundId: round.id,
          batchId: round.batchId,
          students,
          topics: topics.map((t) => ({
            topicId: t.id,
            code: t.code,
            teacherProfileId: t.teacherProfileId,
            status: t.status,
            publishedVersion: t.publishedVersion,
          })),
          shortlists: shortlists.map((s) => ({
            topicId: s.topicId,
            teacherProfileId: s.teacherProfileId,
            items: s.items.map((i) => ({ batchStudentId: i.batchStudentId, rank: i.rank })),
          })),
          topicPriorities: topicPriorityMap,
          existingSupervisionCountByTeacher,
        }

        const inputHash = createHash('sha256').update(stableStringify(inputSnapshot)).digest('hex')

        // 幂等：最新成功运行输入哈希相同则直接返回，不产生重复 run
        const latest = await tx.selectionMatchRun.findFirst({
          where: { roundId, status: 'SUCCEEDED' },
          orderBy: { runNo: 'desc' },
        })
        if (latest && latest.inputHash === inputHash) {
          return this.toRunSummary(latest)
        }

        const output = matchStudents(inputSnapshot)
        const finishedAt = new Date()
        // runNo 需按全部历史最大值递增（含 SUPERSEDED）
        const maxRun = await tx.selectionMatchRun.findFirst({
          where: { roundId },
          orderBy: { runNo: 'desc' },
          select: { runNo: true },
        })
        const runNo = (maxRun?.runNo ?? 0) + 1

        await tx.selectionMatchRun.updateMany({
          where: { roundId, status: 'SUCCEEDED' },
          data: { status: 'SUPERSEDED' },
        })

        const run = await tx.selectionMatchRun.create({
          data: {
            roundId: round.id,
            batchId: round.batchId,
            runNo,
            status: 'SUCCEEDED',
            algorithmVersion: MATCH_ALGORITHM_VERSION,
            inputHash,
            inputSnapshot: inputSnapshot as unknown as Prisma.InputJsonValue,
            outputSnapshot: output as unknown as Prisma.InputJsonValue,
            statistics: output.statistics as unknown as Prisma.InputJsonValue,
            triggerType: 'MANUAL',
            triggeredById: actorId,
            startedAt: now,
            finishedAt,
          },
        })
        if (output.results.length > 0) {
          await tx.selectionMatchResult.createMany({
            data: output.results.map((r) => ({
              runId: run.id,
              roundId: round.id,
              batchId: round.batchId,
              batchStudentId: r.batchStudentId,
              topicId: r.topicId,
              teacherProfileId: r.teacherProfileId,
              outcome: r.outcome,
              studentPriority: r.studentPriority,
              teacherRank: r.teacherRank,
              reasonCode: r.reasonCode,
            })),
          })
        }

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.match.run',
            targetType: 'SELECTION_MATCH_RUN',
            targetId: run.id,
            after: {
              batchId: round.batchId,
              roundId: round.id,
              runNo,
              inputHash,
              matchedCount: output.statistics.matchedCount,
              unmatchedCount: output.statistics.unmatchedCount,
              conflictCount: output.statistics.conflictCount,
            },
          },
          tx,
        )

        return this.toRunSummary(run)
      },
      { maxWait: 10_000, timeout: 30_000 },
    )
  }

  async getLatestMatch(roundId: string, scope: OrganizationScope): Promise<MatchOverview> {
    const round = await this.prisma.selectionRound.findFirst({
      where: { id: roundId, batch: { deletedAt: null, ...batchScopeWhere(scope) } },
    })
    if (!round) throw new NotFoundException('选择轮次不存在或不在授权组织范围内')

    const run = await this.prisma.selectionMatchRun.findFirst({
      where: { roundId, status: 'SUCCEEDED' },
      orderBy: { runNo: 'desc' },
    })

    if (!run) return { run: null, results: [] }

    const rows = await this.prisma.selectionMatchResult.findMany({
      where: { runId: run.id },
      include: {
        topic: {
          include: { versions: { select: { version: true, title: true } } },
        },
        batchStudent: {
          include: {
            studentProfile: {
              include: { user: { select: { realName: true } } },
            },
          },
        },
      },
      orderBy: [{ outcome: 'asc' }, { batchStudentId: 'asc' }],
    })

    const results: MatchResultItem[] = rows.map((row) => {
      const versionRow = row.topic?.versions.find((v) => v.version === row.topic?.publishedVersion)
      return {
        id: row.id,
        batchStudentId: row.batchStudentId,
        studentNo: row.batchStudent.studentProfile.studentNo,
        realName:
          row.batchStudent.studentProfile.user?.realName ?? row.batchStudent.studentProfile.name,
        outcome: row.outcome,
        topicId: row.topicId,
        topicCode: row.topic?.code ?? null,
        topicTitle: versionRow?.title ?? (row.topic ? '' : null),
        teacherProfileId: row.teacherProfileId,
        studentPriority: row.studentPriority,
        teacherRank: row.teacherRank,
        reasonCode: row.reasonCode,
      }
    })

    return { run: this.toRunSummary(run), results }
  }

  private toRunSummary(run: {
    id: string
    roundId: string
    runNo: number
    status: 'SUCCEEDED' | 'SUPERSEDED' | 'FAILED'
    algorithmVersion: string
    inputHash: string
    statistics: Prisma.JsonValue
    startedAt: Date
    finishedAt: Date | null
  }): MatchRunSummary {
    return {
      id: run.id,
      roundId: run.roundId,
      runNo: run.runNo,
      status: run.status,
      algorithmVersion: run.algorithmVersion,
      inputHash: run.inputHash,
      statistics: run.statistics as unknown as MatchStatisticsDto,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
    }
  }
}
