import type {
  CreateTopicInput,
  PaginatedData,
  ReviewTopicInput,
  TopicDetail,
  TopicListItem,
  TopicListQuery,
  TopicReviewItem,
  TopicStatus,
  TopicVersionItem,
  UpdateTopicInput,
} from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import type { Prisma } from '../../../generated/prisma/client.js'
import type {
  TopicModel,
  TopicReviewModel,
  TopicVersionModel,
} from '../../../generated/prisma/models.js'
import { paginate } from '../../common/utils/pagination.util.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import { PermissionService } from '../rbac/authorization/permission.service.js'

/** 教师可申报的批次状态 */
const OPEN_BATCH_STATUSES = ['DRAFT', 'UPCOMING', 'ACTIVE'] as const

/** 教师可撤回的课题状态 */
const WITHDRAWABLE_STATUSES: readonly TopicStatus[] = ['DRAFT', 'PENDING_REVIEW', 'APPROVED']

/** 允许再次提交审核的课题状态 */
const RESUBMITTABLE_STATUSES: readonly TopicStatus[] = ['DRAFT', 'PUBLISHED', 'APPROVED']

/** 学生浏览时排除的课题状态 */
const HIDDEN_TOPIC_STATUSES: readonly TopicStatus[] = ['WITHDRAWN', 'CLOSED']

/** 具有跨组织审核/管理视角的角色 */
const ADMIN_ROLE_CODES = new Set(['SCHOOL_ADMIN', 'DEPARTMENT_ADMIN', 'MAJOR_ADMIN'])

type ViewerKind = 'STUDENT' | 'TEACHER' | 'ADMIN'

interface TopicListRow extends TopicModel {
  batch: { code: string; name: string }
  teacherProfile: {
    id: string
    teacherNo: string
    personnelProfile: {
      primaryOrganizationUnitId: string
      user: { realName: string } | null
    }
  }
  versions: TopicVersionModel[]
}

interface ReviewRow extends TopicReviewModel {
  version: { version: number }
  reviewer: { realName: string }
}

interface TopicVersionDetailRow extends TopicVersionModel {
  reviews: ReviewRow[]
}

interface TopicDetailRow extends Omit<TopicListRow, 'versions'> {
  versions: TopicVersionDetailRow[]
}

const TOPIC_DETAIL_INCLUDE = {
  batch: { select: { code: true, name: true } },
  teacherProfile: {
    select: {
      id: true,
      teacherNo: true,
      personnelProfile: {
        select: {
          primaryOrganizationUnitId: true,
          user: { select: { realName: true } },
        },
      },
    },
  },
  versions: {
    orderBy: { version: 'asc' },
    include: {
      reviews: {
        orderBy: { reviewedAt: 'asc' },
        select: {
          id: true,
          topicVersionId: true,
          reviewerUserId: true,
          decision: true,
          comment: true,
          reviewedAt: true,
          version: { select: { version: true } },
          reviewer: { select: { realName: true } },
        },
      },
    },
  },
} as const

const TOPIC_LIST_INCLUDE = {
  batch: { select: { code: true, name: true } },
  teacherProfile: {
    select: {
      id: true,
      teacherNo: true,
      personnelProfile: {
        select: {
          primaryOrganizationUnitId: true,
          user: { select: { realName: true } },
        },
      },
    },
  },
  versions: { orderBy: { version: 'desc' } },
} as const

/**
 * 课题申报与审核。
 *
 * - Topic.status 是工作流指针；
 * - TopicVersion.status 是具体版本审核状态；
 * - Topic.publishedVersion 是对外版本指针。
 *
 * 三者分离：新版本审核期间 publishedVersion 不变，学生始终看到旧版本快照。
 */
@Injectable()
export class TopicsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly permissionService: PermissionService,
  ) {}

  // ---------------------------------------------------------------------------
  // 教师端
  // ---------------------------------------------------------------------------

  async create(input: CreateTopicInput, actorId: string): Promise<TopicDetail> {
    const teacherProfileId = await this.resolveTeacherProfileId(actorId)

    try {
      const topicId = await this.prisma.$transaction(async (tx) => {
        const batch = await tx.graduationBatch.findFirst({
          where: {
            id: input.batchId,
            deletedAt: null,
            status: { in: [...OPEN_BATCH_STATUSES] },
          },
          select: { id: true },
        })

        if (!batch) throw new BadRequestException('目标批次不存在或当前不可申报课题')

        const topic = await tx.topic.create({
          data: {
            batchId: input.batchId,
            teacherProfileId,
            code: input.code.trim(),
            status: 'DRAFT',
            currentVersion: 1,
          },
        })

        await tx.topicVersion.create({
          data: {
            topicId: topic.id,
            version: 1,
            ...this.versionContent(input, actorId),
            status: 'DRAFT',
            submittedAt: null,
          },
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'graduation.topic.create',
            targetType: 'TOPIC',
            targetId: topic.id,
            after: { batchId: input.batchId, code: topic.code, version: 1 },
          },
          tx,
        )

        return topic.id
      })

      return this.detailById(topicId, 'TEACHER', { actorId })
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('该批次下课题编号已存在')
      }

      throw error
    }
  }

  async update(id: string, input: UpdateTopicInput, actorId: string): Promise<TopicDetail> {
    const teacherProfileId = await this.resolveTeacherProfileId(actorId)

    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.topic.findUnique({
          where: { id },
          include: { versions: { orderBy: { version: 'desc' } } },
        })

        if (!row) throw new NotFoundException('课题不存在')
        if (row.teacherProfileId !== teacherProfileId) {
          throw new ForbiddenException('只能修改本人申报的课题')
        }

        this.assertEditableStatus(row.status)

        const latest = latestVersion(row.versions)
        if (!latest) throw new ConflictException('课题版本数据异常')

        if (latest.status === 'PENDING_REVIEW') {
          throw new ConflictException('已提交审核的版本禁止修改')
        }

        const nextVersion = latest.status === 'DRAFT' ? latest.version : row.currentVersion + 1

        if (latest.status === 'DRAFT') {
          const changed = await tx.topicVersion.updateMany({
            where: { id: latest.id, status: 'DRAFT' },
            data: this.versionContent(input, actorId, latest),
          })

          if (changed.count !== 1) throw new ConflictException('草稿已被其他操作更新，请重试')
        } else {
          await tx.topicVersion.create({
            data: {
              topicId: id,
              version: nextVersion,
              ...this.versionContent(input, actorId, latest),
              status: 'DRAFT',
              submittedAt: null,
            },
          })

          const changed = await tx.topic.updateMany({
            where: { id, currentVersion: row.currentVersion },
            data: { currentVersion: nextVersion, status: 'DRAFT' },
          })

          if (changed.count !== 1) throw new ConflictException('课题版本已被其他操作更新，请重试')
        }

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'graduation.topic.update',
            targetType: 'TOPIC',
            targetId: id,
            before: { version: latest.version, status: latest.status },
            after: { version: nextVersion, title: input.title.trim() },
          },
          tx,
        )
      })

      return this.detailById(id, 'TEACHER', { actorId })
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('课题版本冲突，请刷新后重试')
      }

      throw error
    }
  }

  async submitReview(id: string, actorId: string): Promise<TopicDetail> {
    const teacherProfileId = await this.resolveTeacherProfileId(actorId)

    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.topic.findUnique({
          where: { id },
          include: { versions: { orderBy: { version: 'desc' } } },
        })

        if (!row) throw new NotFoundException('课题不存在')
        if (row.teacherProfileId !== teacherProfileId) {
          throw new ForbiddenException('只能提交本人申报的课题')
        }

        this.assertEditableStatus(row.status)

        const latest = latestVersion(row.versions)
        if (!latest) throw new ConflictException('课题版本数据异常')

        // 重复提交幂等：已处于待审核时直接返回，不产生新版本与重复审计
        if (latest.status === 'PENDING_REVIEW') return

        if (latest.status === 'APPROVED') {
          throw new ConflictException('该版本已审核通过，请先发布后再创建新版本')
        }

        const now = new Date()
        let submittedVersion = latest.version

        if (latest.status === 'DRAFT') {
          const changedVersion = await tx.topicVersion.updateMany({
            where: { id: latest.id, status: 'DRAFT' },
            data: { status: 'PENDING_REVIEW', submittedAt: now },
          })

          if (changedVersion.count !== 1) {
            throw new ConflictException('草稿已被其他操作提交，请刷新后重试')
          }

          const changedTopic = await tx.topic.updateMany({
            where: {
              id,
              currentVersion: latest.version,
              status: { in: [...RESUBMITTABLE_STATUSES] },
            },
            data: { status: 'PENDING_REVIEW', submittedAt: now },
          })

          if (changedTopic.count !== 1) {
            throw new ConflictException('课题状态已被其他操作更新，请刷新后重试')
          }
        } else {
          // RETURNED：先生成新版本，再提交审核，保留被退回版本原文
          submittedVersion = row.currentVersion + 1

          await tx.topicVersion.create({
            data: {
              topicId: id,
              version: submittedVersion,
              title: latest.title,
              abstract: latest.abstract,
              category: latest.category,
              researchDirection: latest.researchDirection,
              objectives: latest.objectives,
              requirements: latest.requirements,
              expectedResults: latest.expectedResults,
              changeNote: latest.changeNote,
              operatorUserId: actorId,
              status: 'PENDING_REVIEW',
              submittedAt: now,
            },
          })

          const changedTopic = await tx.topic.updateMany({
            where: { id, currentVersion: row.currentVersion },
            data: {
              currentVersion: submittedVersion,
              status: 'PENDING_REVIEW',
              submittedAt: now,
            },
          })

          if (changedTopic.count !== 1) {
            throw new ConflictException('课题版本已被其他操作更新，请刷新后重试')
          }
        }

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: 'graduation.topic.submit_review',
            targetType: 'TOPIC',
            targetId: id,
            before: { version: latest.version, status: latest.status },
            after: { version: submittedVersion, status: 'PENDING_REVIEW' },
          },
          tx,
        )
      })

      return this.detailById(id, 'TEACHER', { actorId })
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('课题版本冲突，请刷新后重试')
      }

      throw error
    }
  }

  async withdraw(id: string, actorId: string): Promise<TopicDetail> {
    const teacherProfileId = await this.resolveTeacherProfileId(actorId)

    await this.prisma.$transaction(async (tx) => {
      const row = await tx.topic.findUnique({ where: { id } })

      if (!row) throw new NotFoundException('课题不存在')
      if (row.teacherProfileId !== teacherProfileId) {
        throw new ForbiddenException('只能撤回本人申报的课题')
      }

      if (!WITHDRAWABLE_STATUSES.includes(row.status)) {
        throw new ConflictException('当前状态不能撤回课题')
      }

      const changed = await tx.topic.updateMany({
        where: {
          id,
          teacherProfileId,
          status: { in: [...WITHDRAWABLE_STATUSES] },
        },
        data: { status: 'WITHDRAWN' },
      })

      if (changed.count !== 1) throw new ConflictException('课题状态已被其他操作更新，请刷新后重试')

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'graduation.topic.withdraw',
          targetType: 'TOPIC',
          targetId: id,
          before: { status: row.status, version: row.currentVersion },
          after: { status: 'WITHDRAWN' },
        },
        tx,
      )
    })

    return this.detailById(id, 'TEACHER', { actorId })
  }

  async listMine(query: TopicListQuery, actorId: string): Promise<PaginatedData<TopicListItem>> {
    const teacherProfileId = await this.resolveTeacherProfileId(actorId)
    const where = this.buildListWhere(query, { teacherProfileId })

    return this.listRows(query, where, (row) => row.currentVersion)
  }

  // ---------------------------------------------------------------------------
  // 管理员端
  // ---------------------------------------------------------------------------

  async listPendingReview(
    query: TopicListQuery,
    scope: OrganizationScope,
  ): Promise<PaginatedData<TopicListItem>> {
    const where = this.buildListWhere(query, {
      status: 'PENDING_REVIEW',
      ...topicScopeWhere(scope),
    })

    return this.listRows(query, where, (row) => row.currentVersion)
  }

  async review(
    id: string,
    input: ReviewTopicInput,
    actorId: string,
    scope: OrganizationScope,
  ): Promise<TopicDetail> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.topic.findUnique({
        where: { id },
        include: {
          teacherProfile: {
            select: {
              personnelProfile: { select: { primaryOrganizationUnitId: true } },
            },
          },
          versions: { orderBy: { version: 'desc' } },
        },
      })

      if (!row) throw new NotFoundException('课题不存在')
      assertAdminScope(row, scope)

      const version = row.versions.find((item) => item.version === row.currentVersion)

      if (!version || version.status !== 'PENDING_REVIEW') {
        throw new ConflictException('当前版本不在待审核状态')
      }

      const decision = input.decision
      const nextVersionStatus = decision === 'APPROVED' ? 'APPROVED' : 'RETURNED'
      const changedVersion = await tx.topicVersion.updateMany({
        where: { id: version.id, status: 'PENDING_REVIEW' },
        data: { status: nextVersionStatus },
      })

      if (changedVersion.count !== 1) {
        throw new ConflictException('该版本已被其他审核人处理，请刷新后重试')
      }

      await tx.topicReview.create({
        data: {
          topicVersionId: version.id,
          reviewerUserId: actorId,
          decision,
          comment: this.optionalText(input.comment),
        },
      })

      const nextTopicStatus: TopicStatus =
        decision === 'APPROVED' ? 'APPROVED' : row.publishedVersion !== null ? 'PUBLISHED' : 'DRAFT'

      const changedTopic = await tx.topic.updateMany({
        where: { id, currentVersion: row.currentVersion, status: 'PENDING_REVIEW' },
        data: { status: nextTopicStatus },
      })

      if (changedTopic.count !== 1) {
        throw new ConflictException('课题状态已被其他操作更新，请刷新后重试')
      }

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'graduation.topic.review',
          targetType: 'TOPIC',
          targetId: id,
          after: { version: version.version, decision, topicStatus: nextTopicStatus },
        },
        tx,
      )
    })

    return this.detailById(id, 'ADMIN', { scope })
  }

  async publish(id: string, actorId: string, scope: OrganizationScope): Promise<TopicDetail> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.topic.findUnique({
        where: { id },
        include: {
          teacherProfile: {
            select: {
              personnelProfile: { select: { primaryOrganizationUnitId: true } },
            },
          },
          versions: { orderBy: { version: 'desc' } },
        },
      })

      if (!row) throw new NotFoundException('课题不存在')
      assertAdminScope(row, scope)

      const version = row.versions.find((item) => item.version === row.currentVersion)

      if (!version || version.status !== 'APPROVED') {
        throw new ConflictException('当前版本尚未审核通过，不能发布')
      }

      // 重复发布幂等：已发布版本正是当前版本时不做任何写入
      if (row.status === 'PUBLISHED' && row.publishedVersion === row.currentVersion) return

      if (row.status !== 'APPROVED') {
        throw new ConflictException('只有审核通过的课题可以发布')
      }

      const changed = await tx.topic.updateMany({
        where: { id, status: 'APPROVED', currentVersion: row.currentVersion },
        data: {
          status: 'PUBLISHED',
          publishedVersion: row.currentVersion,
          publishedAt: new Date(),
        },
      })

      if (changed.count !== 1) throw new ConflictException('课题状态已被其他操作更新，请刷新后重试')

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'graduation.topic.publish',
          targetType: 'TOPIC',
          targetId: id,
          after: { version: row.currentVersion, status: 'PUBLISHED' },
        },
        tx,
      )
    })

    return this.detailById(id, 'ADMIN', { scope })
  }

  async close(id: string, actorId: string, scope: OrganizationScope): Promise<TopicDetail> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.topic.findUnique({
        where: { id },
        include: {
          teacherProfile: {
            select: {
              personnelProfile: { select: { primaryOrganizationUnitId: true } },
            },
          },
        },
      })

      if (!row) throw new NotFoundException('课题不存在')
      assertAdminScope(row, scope)

      if (row.status !== 'PUBLISHED') {
        throw new ConflictException('只有已发布的课题可以关闭')
      }

      const changed = await tx.topic.updateMany({
        where: { id, status: 'PUBLISHED' },
        data: { status: 'CLOSED', closedAt: new Date() },
      })

      if (changed.count !== 1) throw new ConflictException('课题状态已被其他操作更新，请刷新后重试')

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'graduation.topic.close',
          targetType: 'TOPIC',
          targetId: id,
          after: { status: 'CLOSED' },
        },
        tx,
      )
    })

    return this.detailById(id, 'ADMIN', { scope })
  }

  async listReviews(id: string, scope: OrganizationScope): Promise<TopicReviewItem[]> {
    const row = await this.loadDetail(id)

    if (!row) throw new NotFoundException('课题不存在')
    assertAdminScope(row, scope)

    return row.versions
      .flatMap((version) => version.reviews ?? [])
      .toSorted((a, b) => a.reviewedAt.getTime() - b.reviewedAt.getTime())
      .map((item) => this.toReviewItem(item))
  }

  // ---------------------------------------------------------------------------
  // 读取与可见性
  // ---------------------------------------------------------------------------

  /**
   * GET /topics/:id：按角色裁剪可见内容。
   * 学生只能看到 publishedVersion 对应的版本快照，且不能读取审核记录。
   */
  async findDetail(
    id: string,
    actorId: string,
    scope: OrganizationScope = { kind: 'NONE' },
  ): Promise<TopicDetail> {
    const viewer = await this.resolveViewer(actorId, scope)

    return this.detailById(id, viewer, { actorId, scope })
  }

  /**
   * GET /topics：管理员按组织范围浏览全部课题；其他角色只能浏览已发布课题。
   */
  async listPublished(
    query: TopicListQuery,
    actorId: string,
    scope: OrganizationScope = { kind: 'NONE' },
  ): Promise<PaginatedData<TopicListItem>> {
    const viewer = await this.resolveViewer(actorId, scope)

    if (viewer === 'ADMIN') {
      const where = this.buildListWhere(query, topicScopeWhere(scope))

      return this.listRows(query, where, (row) => row.currentVersion)
    }

    const where: Prisma.TopicWhereInput = {
      ...this.buildListWhere(query, { publishedVersion: { not: null } }),
      status: query.status ?? { notIn: [...HIDDEN_TOPIC_STATUSES] },
    }

    return this.listRows(query, where, (row) => row.publishedVersion ?? row.currentVersion)
  }

  // ---------------------------------------------------------------------------
  // 内部辅助
  // ---------------------------------------------------------------------------

  private async resolveViewer(actorId: string, scope: OrganizationScope): Promise<ViewerKind> {
    const assignments = await this.permissionService.findEffectiveAssignments(actorId)
    const roleCodes = assignments.map((item) => item.roleCode)

    const hasElevatedRole = roleCodes.some(
      (code) => code === 'TEACHER' || ADMIN_ROLE_CODES.has(code),
    )

    if (roleCodes.includes('STUDENT') && !hasElevatedRole) return 'STUDENT'
    if (scope.kind !== 'NONE' || roleCodes.some((code) => ADMIN_ROLE_CODES.has(code)))
      return 'ADMIN'

    return 'TEACHER'
  }

  private async resolveTeacherProfileId(actorId: string): Promise<string> {
    const profile = await this.prisma.teacherProfile.findFirst({
      where: { personnelProfile: { userId: actorId } },
      select: { id: true },
    })

    if (!profile) throw new ForbiddenException('当前用户没有教师档案，不能管理课题')

    return profile.id
  }

  private assertEditableStatus(status: TopicStatus): void {
    if (status === 'CLOSED' || status === 'WITHDRAWN') {
      throw new ConflictException('课题已关闭或已撤回，不能继续修改')
    }
  }

  private async loadDetail(id: string): Promise<TopicDetailRow | null> {
    const row = await this.prisma.topic.findUnique({
      where: { id },
      include: TOPIC_DETAIL_INCLUDE,
    })

    return row as unknown as TopicDetailRow | null
  }

  private async detailById(
    id: string,
    viewer: ViewerKind,
    options: { actorId?: string; scope?: OrganizationScope } = {},
  ): Promise<TopicDetail> {
    const row = await this.loadDetail(id)

    if (!row) throw new NotFoundException('课题不存在')

    if (viewer === 'STUDENT') {
      if (row.publishedVersion === null || row.status === 'WITHDRAWN' || row.status === 'CLOSED') {
        throw new NotFoundException('课题不存在')
      }

      return this.toDetail(row, viewer)
    }

    if (viewer === 'TEACHER') {
      if (!options.actorId) throw new ForbiddenException('缺少当前用户身份')
      const teacherProfileId = await this.resolveTeacherProfileId(options.actorId)

      if (row.teacherProfileId !== teacherProfileId) {
        throw new ForbiddenException('无权查看他人课题')
      }
    } else {
      assertAdminScope(row, options.scope ?? { kind: 'NONE' })
    }

    return this.toDetail(row, viewer)
  }

  private async listRows(
    query: TopicListQuery,
    where: Prisma.TopicWhereInput,
    titleVersion: (row: TopicListRow) => number,
  ): Promise<PaginatedData<TopicListItem>> {
    const result = await paginate(
      query,
      (args) =>
        this.prisma.topic.findMany({
          where,
          include: TOPIC_LIST_INCLUDE,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...args,
        }) as unknown as Promise<TopicListRow[]>,
      () => this.prisma.topic.count({ where }),
    )

    return {
      ...result,
      list: result.list.map((row) => this.toItem(row, titleVersion(row))),
    }
  }

  private buildListWhere(
    query: TopicListQuery,
    extra: Prisma.TopicWhereInput = {},
  ): Prisma.TopicWhereInput {
    return {
      ...(query.batchId === undefined ? {} : { batchId: query.batchId }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.keyword === undefined
        ? {}
        : {
            OR: [
              { code: { contains: query.keyword } },
              { batch: { code: { contains: query.keyword } } },
              { batch: { name: { contains: query.keyword } } },
              { teacherProfile: { teacherNo: { contains: query.keyword } } },
              { versions: { some: { title: { contains: query.keyword } } } },
            ],
          }),
      // 业务强制条件（归属、待审核、组织范围）优先，避免查询参数放宽授权
      ...extra,
    }
  }

  private versionContent(input: UpdateTopicInput, actorId: string, base?: TopicVersionModel) {
    return {
      title: input.title.trim(),
      abstract: input.abstract.trim(),
      category:
        input.category === undefined ? (base?.category ?? null) : this.optionalText(input.category),
      researchDirection:
        input.researchDirection === undefined
          ? (base?.researchDirection ?? null)
          : this.optionalText(input.researchDirection),
      objectives:
        input.objectives === undefined
          ? (base?.objectives ?? null)
          : this.optionalText(input.objectives),
      requirements:
        input.requirements === undefined
          ? (base?.requirements ?? null)
          : this.optionalText(input.requirements),
      expectedResults:
        input.expectedResults === undefined
          ? (base?.expectedResults ?? null)
          : this.optionalText(input.expectedResults),
      changeNote: input.changeNote === undefined ? null : this.optionalText(input.changeNote),
      operatorUserId: actorId,
    }
  }

  private optionalText(value?: string | null): string | null {
    const trimmed = value?.trim()

    return trimmed ? trimmed : null
  }

  private toItem(row: TopicListRow, titleVersion: number): TopicListItem {
    const version =
      row.versions.find((item) => item.version === titleVersion) ?? row.versions[0] ?? null

    return {
      id: row.id,
      batchId: row.batchId,
      batchCode: row.batch.code,
      batchName: row.batch.name,
      teacherProfileId: row.teacherProfileId,
      teacherName: row.teacherProfile.personnelProfile.user?.realName ?? '',
      teacherNo: row.teacherProfile.teacherNo,
      code: row.code,
      status: row.status,
      currentVersion: row.currentVersion,
      publishedVersion: row.publishedVersion,
      title: version?.title ?? '',
      submittedAt: row.submittedAt?.toISOString() ?? null,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  private toVersionItem(row: TopicVersionModel): TopicVersionItem {
    return {
      id: row.id,
      version: row.version,
      title: row.title,
      abstract: row.abstract,
      category: row.category,
      researchDirection: row.researchDirection,
      objectives: row.objectives,
      requirements: row.requirements,
      expectedResults: row.expectedResults,
      changeNote: row.changeNote,
      status: row.status,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }
  }

  private toReviewItem(row: ReviewRow): TopicReviewItem {
    return {
      id: row.id,
      topicVersionId: row.topicVersionId,
      version: row.version.version,
      reviewerUserId: row.reviewerUserId,
      reviewerName: row.reviewer.realName,
      decision: row.decision,
      comment: row.comment,
      reviewedAt: row.reviewedAt.toISOString(),
    }
  }

  private toDetail(row: TopicDetailRow, viewer: ViewerKind): TopicDetail {
    const titleVersion = viewer === 'STUDENT' ? (row.publishedVersion ?? 0) : row.currentVersion
    const visibleVersions =
      viewer === 'STUDENT'
        ? row.versions.filter((item) => item.version === row.publishedVersion)
        : row.versions
    const allReviews =
      viewer === 'STUDENT'
        ? []
        : row.versions
            .flatMap((version) => version.reviews ?? [])
            .toSorted((a, b) => a.reviewedAt.getTime() - b.reviewedAt.getTime())

    return {
      ...this.toItem(row, titleVersion),
      versions: visibleVersions.map((item) => this.toVersionItem(item)),
      reviews: allReviews.map((item) => this.toReviewItem(item)),
    }
  }
}

/** 组织范围必须真正落到课题查询条件中，NONE 绝不退化为全量 */
function topicScopeWhere(scope: OrganizationScope): Prisma.TopicWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的课题组织范围')

  return {
    teacherProfile: {
      personnelProfile: { primaryOrganizationUnitId: { in: scope.orgUnitIds } },
    },
  }
}

/** 单条写操作的目标必须在管理员授权范围内 */
function assertAdminScope(
  row: {
    teacherProfile: { personnelProfile: { primaryOrganizationUnitId: string } }
  },
  scope: OrganizationScope,
): void {
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的课题审核组织范围')
  if (scope.kind === 'ALL') return

  const orgUnitId = row.teacherProfile.personnelProfile.primaryOrganizationUnitId

  if (!orgUnitId || !scope.orgUnitIds.includes(orgUnitId)) {
    throw organizationForbidden('目标课题不在授权组织范围内')
  }
}

/** 按版本号取最新版本，不依赖查询返回顺序 */
function latestVersion(versions: TopicVersionModel[]): TopicVersionModel | undefined {
  return versions.reduce<TopicVersionModel | undefined>(
    (latest, item) => (!latest || item.version > latest.version ? item : latest),
    undefined,
  )
}

function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false

  return Reflect.get(error, 'code') === 'P2002'
}
