import type {
  SaveShortlistInput,
  TeacherApplicationsOverview,
  TeacherShortlistHeaderDto,
  TeacherShortlistItemDto,
  TopicApplicantDto,
  TopicShortlistView,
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
import type { SaveShortlistBody } from './selection.schema.js'

type RoundRow = Prisma.SelectionRoundGetPayload<{
  include: { batch: { select: { code: true; name: true; status: true } } }
}>

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  )
}

/**
 * 双向选择 P3：教师拟接收名单与自动保存。
 *
 * - 教师只查看与维护本人申报课题收到的申请；
 * - 教师仅在 teacherStartAt <= now < teacherEndAt 阶段查看申请并自动保存；
 * - 名单主体与明细分离：主体存在即「已保存过」，允许零明细（空名单）；
 * - 自动保存使用 revision 乐观并发控制 + 整单替换，无单独提交按钮；
 * - 不保存未入选学生与拒绝原因；截止后由时间判定锁定，不可通过 API 绕过。
 */
@Injectable()
export class TeacherShortlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listMyApplications(
    batchId: string | undefined,
    actorId: string,
  ): Promise<TeacherApplicationsOverview> {
    const teacher = await this.resolveTeacher(actorId)
    const serverNow = new Date()

    const round = await this.prisma.selectionRound.findFirst({
      where: {
        batch: { deletedAt: null },
        ...(batchId ? { batchId } : {}),
      },
      include: { batch: { select: { code: true, name: true, status: true } } },
      orderBy: [{ preferenceEndAt: 'desc' }, { createdAt: 'desc' }],
    })

    if (!round) {
      return {
        round: null,
        serverNow: serverNow.toISOString(),
        stageOpen: false,
        isLocked: false,
        topics: [],
      }
    }

    const stageOpen = serverNow >= round.teacherStartAt
    const isLocked = serverNow >= round.teacherEndAt

    const topics = await this.prisma.topic.findMany({
      where: {
        batchId: round.batchId,
        teacherProfileId: teacher.id,
        status: 'PUBLISHED',
      },
      include: { versions: true },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
    })

    if (topics.length === 0) {
      return {
        round: this.toRoundItem(round),
        serverNow: serverNow.toISOString(),
        stageOpen,
        isLocked,
        topics: [],
      }
    }

    const topicIds = topics.map((t) => t.id)
    const headers = await this.prisma.teacherShortlist.findMany({
      where: { roundId: round.id, topicId: { in: topicIds } },
      include: { items: { orderBy: { rank: 'asc' } } },
    })
    const headerByTopic = new Map(headers.map((h) => [h.topicId, h]))

    // 未进入教师拟接收阶段时，不提前暴露申请学生明细
    const applicantsByTopic = new Map<string, TopicApplicantDto[]>()
    if (stageOpen) {
      const preferenceItems = await this.prisma.studentPreferenceItem.findMany({
        where: {
          roundId: round.id,
          topicId: { in: topicIds },
          preference: { status: { in: ['SUBMITTED', 'LOCKED'] } },
        },
        include: {
          preference: {
            select: {
              preferenceCount: true,
              batchStudent: {
                select: {
                  studentProfile: {
                    select: { studentNo: true, name: true, user: { select: { realName: true } } },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ priority: 'asc' }, { id: 'asc' }],
      })

      for (const item of preferenceItems) {
        const list = applicantsByTopic.get(item.topicId) ?? []
        list.push({
          batchStudentId: item.batchStudentId,
          studentNo: item.preference.batchStudent.studentProfile.studentNo,
          realName:
            item.preference.batchStudent.studentProfile.user?.realName ??
            item.preference.batchStudent.studentProfile.name,
          priority: item.priority,
          preferenceCount: item.preference.preferenceCount,
        })
        applicantsByTopic.set(item.topicId, list)
      }
    }

    const topicViews: TopicShortlistView[] = topics.map((topic) => {
      const versionRow = topic.versions.find((v) => v.version === topic.publishedVersion)
      const header = headerByTopic.get(topic.id)

      return {
        topicId: topic.id,
        topicCode: topic.code,
        topicTitle: versionRow?.title ?? '',
        applicants: applicantsByTopic.get(topic.id) ?? [],
        shortlist: header
          ? {
              id: header.id,
              revision: header.revision,
              savedAt: header.savedAt.toISOString(),
              items: header.items.map((item) => ({
                batchStudentId: item.batchStudentId,
                rank: item.rank,
              })),
            }
          : null,
      }
    })

    return {
      round: this.toRoundItem(round),
      serverNow: serverNow.toISOString(),
      stageOpen,
      isLocked,
      topics: topicViews,
    }
  }

  async saveShortlist(
    topicId: string,
    input: SaveShortlistInput,
    actorId: string,
  ): Promise<TeacherShortlistHeaderDto> {
    const rankItems = input.rankItems.map((item) => ({ ...item }))

    // 允许空名单（rankItems = []），非空时校验不重复与 rank 连续
    const studentIds = rankItems.map((i) => i.batchStudentId)
    if (new Set(studentIds).size !== studentIds.length) {
      throw new BadRequestException('拟接收名单中学生不能重复')
    }

    if (rankItems.length > 0) {
      const sortedRanks = rankItems.map((i) => i.rank).toSorted((a, b) => a - b)
      for (let i = 0; i < sortedRanks.length; i += 1) {
        if (sortedRanks[i] !== i + 1) {
          throw new BadRequestException('拟接收排序 rank 必须从 1 连续递增')
        }
      }
    }

    const orderedByRank = rankItems.toSorted((a, b) => a.rank - b.rank)

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM selection_rounds WHERE id = ${input.roundId} FOR UPDATE`

        const round = await tx.selectionRound.findUnique({ where: { id: input.roundId } })
        if (!round) throw new NotFoundException('选择轮次不存在')

        const now = new Date()
        if (now < round.teacherStartAt) {
          throw new BadRequestException('教师拟接收阶段尚未开始，请等待学生志愿截止')
        }
        if (now >= round.teacherEndAt) {
          throw new ConflictException('教师拟接收名单已截止锁定，无法继续修改')
        }

        const teacher = await tx.teacherProfile.findFirst({
          where: { personnelProfile: { userId: actorId }, status: 'ACTIVE' },
          include: {
            personnelProfile: { select: { status: true, primaryOrganizationUnitId: true } },
          },
        })
        if (!teacher || teacher.personnelProfile.status !== 'ACTIVE') {
          throw new ForbiddenException('当前用户不是有效在职教师')
        }

        const topic = await tx.topic.findUnique({ where: { id: topicId } })
        if (!topic || topic.batchId !== round.batchId) {
          throw new BadRequestException('课题不属于该轮次所在批次')
        }
        if (topic.teacherProfileId !== teacher.id) {
          throw new ForbiddenException('只能维护本人课题的拟接收名单')
        }

        if (studentIds.length > 0) {
          const matched = await tx.studentPreferenceItem.findMany({
            where: {
              roundId: round.id,
              topicId: topic.id,
              batchStudentId: { in: studentIds },
              preference: { status: { in: ['SUBMITTED', 'LOCKED'] } },
            },
            select: { batchStudentId: true },
          })
          const matchedSet = new Set(matched.map((m) => m.batchStudentId))
          if (matchedSet.size !== studentIds.length) {
            throw new BadRequestException('拟接收名单包含未填报该课题的学生')
          }
        }

        // 锁定名单主体行（存在时），避免并发自动保存互相覆盖
        await tx.$queryRaw`
          SELECT id FROM teacher_shortlists
          WHERE batch_id = ${round.batchId} AND round_id = ${round.id} AND topic_id = ${topic.id}
          FOR UPDATE
        `

        const existing = await tx.teacherShortlist.findUnique({
          where: {
            batchId_roundId_topicId: {
              batchId: round.batchId,
              roundId: round.id,
              topicId: topic.id,
            },
          },
          include: { items: { orderBy: { rank: 'asc' } } },
        })

        if (
          input.expectedRevision !== undefined &&
          existing &&
          input.expectedRevision !== existing.revision
        ) {
          throw new ConflictException(
            `名单已被其他自动保存更新（当前版本 v${existing.revision}），请刷新合并`,
          )
        }

        if (
          existing &&
          existing.items.length === orderedByRank.length &&
          existing.items.every(
            (item, index) => item.batchStudentId === orderedByRank[index]!.batchStudentId,
          )
        ) {
          return existing.id
        }

        let shortlistId: string
        let nextRevision: number

        if (existing) {
          shortlistId = existing.id
          nextRevision = existing.revision + 1
          await tx.teacherShortlistItem.deleteMany({ where: { shortlist: { id: existing.id } } })
          await tx.teacherShortlist.update({
            where: { id: existing.id },
            data: { revision: nextRevision, savedAt: now, savedById: actorId },
          })
        } else {
          const created = await tx.teacherShortlist.create({
            data: {
              batchId: round.batchId,
              roundId: round.id,
              topicId: topic.id,
              teacherProfileId: teacher.id,
              revision: 1,
              savedAt: now,
              savedById: actorId,
            },
          })
          shortlistId = created.id
          nextRevision = 1
        }

        if (orderedByRank.length > 0) {
          await tx.teacherShortlistItem.createMany({
            data: orderedByRank.map((item, index) => ({
              batchId: round.batchId,
              roundId: round.id,
              topicId: topic.id,
              batchStudentId: item.batchStudentId,
              rank: index + 1,
            })),
          })
        }

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'selection.shortlist.autosave',
            targetType: 'TEACHER_SHORTLIST',
            targetId: shortlistId,
            scopeOrgUnitId: teacher.personnelProfile.primaryOrganizationUnitId,
            after: {
              batchId: round.batchId,
              roundId: round.id,
              topicId: topic.id,
              revision: nextRevision,
              count: orderedByRank.length,
            },
          },
          tx,
        )

        return shortlistId
      })

      const header = await this.prisma.teacherShortlist.findUniqueOrThrow({
        where: { id: result },
        include: { items: { orderBy: { rank: 'asc' } } },
      })

      const items: TeacherShortlistItemDto[] = header.items.map((item) => ({
        batchStudentId: item.batchStudentId,
        rank: item.rank,
      }))

      return {
        id: header.id,
        revision: header.revision,
        savedAt: header.savedAt.toISOString(),
        items,
      }
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('名单自动保存存在并发冲突，请重试')
      }
      throw error
    }
  }

  async listTopicPriorities(
    batchId: string | undefined,
    actorId: string,
  ): Promise<{ roundId: string | null; items: import('@graduation/shared').TopicPriorityView[] }> {
    const teacher = await this.resolveTeacher(actorId)
    const round = await this.prisma.selectionRound.findFirst({
      where: { ...(batchId ? { batchId } : {}), batch: { deletedAt: null } },
      orderBy: [{ preferenceEndAt: 'desc' }, { createdAt: 'desc' }],
    })
    if (!round) return { roundId: null, items: [] }

    const topics = await this.prisma.topic.findMany({
      where: { batchId: round.batchId, teacherProfileId: teacher.id, status: 'PUBLISHED' },
      include: { versions: true },
    })
    const priorities = await this.prisma.teacherTopicPriority.findMany({
      where: { roundId: round.id, teacherProfileId: teacher.id },
    })
    const priorityMap = new Map(priorities.map((p) => [p.topicId, p.priority]))

    const items = topics
      .map((topic) => ({
        topicId: topic.id,
        topicCode: topic.code,
        topicTitle: topic.versions.find((v) => v.version === topic.publishedVersion)?.title ?? '',
        priority: priorityMap.get(topic.id) ?? null,
      }))
      .toSorted((a, b) => {
        if (a.priority !== null && b.priority !== null) return a.priority - b.priority
        if (a.priority !== null) return -1
        if (b.priority !== null) return 1
        return a.topicCode.localeCompare(b.topicCode)
      })

    return { roundId: round.id, items }
  }

  async saveTopicPriorities(
    input: { roundId: string; items: Array<{ topicId: string; priority: number }> },
    actorId: string,
  ): Promise<{ roundId: string | null; items: import('@graduation/shared').TopicPriorityView[] }> {
    const teacher = await this.resolveTeacher(actorId)
    const ids = input.items.map((i) => i.topicId)
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('课题优先级列表中存在重复课题')
    if (input.items.length > 0) {
      const sorted = input.items.map((i) => i.priority).toSorted((a, b) => a - b)
      for (let i = 0; i < sorted.length; i += 1) {
        if (sorted[i] !== i + 1) throw new BadRequestException('课题优先级必须从 1 连续递增')
      }
    }

    const batchId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM selection_rounds WHERE id = ${input.roundId} FOR UPDATE`
      const round = await tx.selectionRound.findUnique({ where: { id: input.roundId } })
      if (!round) throw new NotFoundException('选择轮次不存在')

      const topics = await tx.topic.findMany({
        where: { id: { in: ids }, teacherProfileId: teacher.id, batchId: round.batchId },
        select: { id: true },
      })
      if (topics.length !== ids.length) throw new BadRequestException('只能设置本人课题的优先级')

      await tx.teacherTopicPriority.deleteMany({
        where: { roundId: round.id, teacherProfileId: teacher.id },
      })
      if (input.items.length > 0) {
        await tx.teacherTopicPriority.createMany({
          data: input.items.map((item) => ({
            batchId: round.batchId,
            roundId: round.id,
            teacherProfileId: teacher.id,
            topicId: item.topicId,
            priority: item.priority,
          })),
        })
      }

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'selection.topic_priority.save',
          targetType: 'TEACHER_PROFILE',
          targetId: teacher.id,
          after: { batchId: round.batchId, roundId: round.id, count: input.items.length },
        },
        tx,
      )

      return round.batchId
    })

    return this.listTopicPriorities(batchId, actorId)
  }

  private async resolveTeacher(actorId: string) {
    const teacher = await this.prisma.teacherProfile.findFirst({
      where: { personnelProfile: { userId: actorId } },
      select: { id: true },
    })
    if (!teacher) throw new ForbiddenException('当前用户没有教师档案')
    return teacher
  }

  private toRoundItem(row: RoundRow) {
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
}

export type { SaveShortlistBody }
