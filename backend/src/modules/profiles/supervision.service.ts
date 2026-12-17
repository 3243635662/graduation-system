import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import type {
  Prisma,
  SupervisionRevocationReason,
  SupervisionSource,
} from '../../../generated/prisma/client.js'
import { paginate } from '../../common/utils/pagination.util.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import {
  organizationForbidden,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import type {
  AssignSupervisionBody,
  ReassignSupervisionBody,
  SupervisionQuery,
} from './supervision.schema.js'

/** 默认指导人数上限；部署时可用环境变量覆盖 */
const DEFAULT_MAX_STUDENTS_PER_TEACHER = 10

function maxStudentsPerTeacher(): number {
  const raw = Number(process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'])

  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_MAX_STUDENTS_PER_TEACHER
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  )
}

/** 组织范围必须真正落到 Prisma where；NONE 直接失败关闭 */
function supervisionScopeWhere(scope: OrganizationScope): Prisma.SupervisionAssignmentWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的指导关系组织范围')

  return { studentProfile: { classId: { in: scope.orgUnitIds } } }
}

function supervisionHistoryScopeWhere(
  scope: OrganizationScope,
): Prisma.SupervisionAssignmentHistoryWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的指导关系组织范围')

  return { studentProfile: { classId: { in: scope.orgUnitIds } } }
}

/** 学生班级 / 教师归属只要有一个不在授权子树内，就拒绝该操作 */
function assertScopeOrgUnit(
  scope: OrganizationScope,
  orgUnitId: string | null,
  message: string,
): void {
  if (scope.kind === 'ALL') return
  if (scope.kind === 'NONE') throw organizationForbidden('没有可用的指导关系组织范围')

  if (orgUnitId === null || !scope.orgUnitIds.includes(orgUnitId)) {
    throw organizationForbidden(message)
  }
}

/**
 * 统一师生指导关系服务（AssignmentService）
 *
 * 所有来源（手动、双向选择、导入）都必须走这里：
 * - 当前表只保存生效关系，撤销写不可变历史；
 * - 同一学生同一批次只有一名主指导教师；
 * - 改派必须显式撤销旧关系并给出原因，禁止静默覆盖；
 * - 教师指导人数有上限；教师角色本身不依赖是否存在指导关系。
 */
@Injectable()
export class SupervisionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async assertAssignable(
    input: Pick<
      AssignSupervisionBody,
      'studentProfileId' | 'teacherProfileId' | 'batchId' | 'isPrimary'
    >,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    /** 改派场景：旧关系已在同事务内撤销，不再把自身当作冲突 */
    skipPrimaryConflict = false,
    /** 仅 HTTP 接口传入；导入等内部受信任链路保持原签名 */
    scope?: OrganizationScope,
  ) {
    if (scope?.kind === 'NONE') {
      throw organizationForbidden('没有可用的指导关系组织范围')
    }

    const batch = await client.graduationBatch.findFirst({
      where: { id: input.batchId, deletedAt: null },
      select: { id: true, status: true },
    })

    if (!batch) throw new NotFoundException('毕业批次不存在')
    if (batch.status === 'COMPLETED' || batch.status === 'ARCHIVED') {
      throw new BadRequestException('该毕业批次已结束，不能再建立指导关系')
    }

    const participationWhere: Prisma.BatchStudentWhereInput = {
      batchId: input.batchId,
      studentProfileId: input.studentProfileId,
      status: 'ACTIVE',
      ...(scope && scope.kind === 'SUBTREE'
        ? { studentProfile: { classId: { in: scope.orgUnitIds } } }
        : {}),
    }
    const participation = await client.batchStudent.findFirst({
      where: participationWhere,
      select: { id: true },
    })

    if (!participation) {
      // 区分「学生根本没参加批次」与「参加了但不在本管理员范围内」，避免通过错误信息探测越权数据
      if (scope?.kind === 'SUBTREE') {
        const anyParticipation = await client.batchStudent.findFirst({
          where: {
            batchId: input.batchId,
            studentProfileId: input.studentProfileId,
            status: 'ACTIVE',
          },
          select: { id: true },
        })

        if (anyParticipation) throw organizationForbidden('目标学生不在授权范围内')
      }

      throw new BadRequestException('该学生未参与此毕业批次')
    }

    const teacher = await client.teacherProfile.findUnique({
      where: { id: input.teacherProfileId },
      select: {
        id: true,
        status: true,
        personnelProfile: {
          select: { status: true, primaryOrganizationUnitId: true },
        },
      },
    })

    if (!teacher || teacher.status !== 'ACTIVE' || teacher.personnelProfile.status !== 'ACTIVE') {
      throw new BadRequestException('指导教师不存在或已不在职')
    }

    if (scope) {
      assertScopeOrgUnit(
        scope,
        teacher.personnelProfile.primaryOrganizationUnitId,
        '指导教师不在授权范围内',
      )
    }

    if (input.isPrimary && !skipPrimaryConflict) {
      const existing = await client.supervisionAssignment.findFirst({
        where: {
          studentProfileId: input.studentProfileId,
          batchId: input.batchId,
          isPrimary: true,
        },
        select: { id: true },
      })

      if (existing)
        throw new ConflictException('该学生在此批次已有主指导教师，请先撤销或走改派流程')
    }

    const count = await client.supervisionAssignment.count({
      where: { teacherProfileId: input.teacherProfileId, batchId: input.batchId },
    })

    if (count >= maxStudentsPerTeacher()) {
      throw new BadRequestException('该教师在本批次指导人数已达上限')
    }
  }

  async assign(
    input: AssignSupervisionBody,
    actorId: string,
    tx?: Prisma.TransactionClient,
    scope?: OrganizationScope,
  ) {
    const client = tx ?? this.prisma
    await this.assertAssignable(input, client, false, scope)

    const validUntil = input.validUntil ? new Date(input.validUntil) : null

    if (validUntil && Number.isNaN(validUntil.getTime())) {
      throw new BadRequestException('指导关系有效期格式不正确')
    }

    const createAssignment = async (db: Prisma.TransactionClient) => {
      const created = await db.supervisionAssignment.create({
        data: {
          studentProfileId: input.studentProfileId,
          teacherProfileId: input.teacherProfileId,
          batchId: input.batchId,
          isPrimary: input.isPrimary,
          source: input.source as SupervisionSource,
          validUntil,
          assignedById: actorId,
          createdById: actorId,
        },
        include: {
          studentProfile: { select: { studentNo: true, name: true } },
          teacherProfile: { select: { teacherNo: true } },
        },
      })

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'supervision.assignment.create',
          targetType: 'SUPERVISION_ASSIGNMENT',
          targetId: created.id,
          scopeOrgUnitId: input.batchId,
          after: {
            studentProfileId: input.studentProfileId,
            teacherProfileId: input.teacherProfileId,
            batchId: input.batchId,
            source: input.source,
            isPrimary: input.isPrimary,
          },
        },
        db,
      )

      return created
    }

    try {
      return tx ? await createAssignment(tx) : await this.prisma.$transaction(createAssignment)
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('该学生在此批次已存在同类型指导关系')
      }

      throw error
    }
  }

  private async revokeInTx(
    tx: Prisma.TransactionClient,
    assignment: {
      id: string
      studentProfileId: string
      teacherProfileId: string
      batchId: string
      isPrimary: boolean
      source: SupervisionSource
      validFrom: Date
      validUntil: Date | null
      assignedById: string | null
    },
    reason: SupervisionRevocationReason,
    note: string | null,
    actorId: string,
  ) {
    await tx.supervisionAssignmentHistory.create({
      data: {
        assignmentId: assignment.id,
        studentProfileId: assignment.studentProfileId,
        teacherProfileId: assignment.teacherProfileId,
        batchId: assignment.batchId,
        isPrimary: assignment.isPrimary,
        source: assignment.source,
        validFrom: assignment.validFrom,
        validUntil: assignment.validUntil,
        assignedById: assignment.assignedById,
        revokedAt: new Date(),
        revokedById: actorId,
        revocationReason: reason,
        reason: note,
      },
    })

    await tx.supervisionAssignment.delete({ where: { id: assignment.id } })
  }

  /** 按指导关系关联的学生校验范围，写操作不能只凭关系 ID 直接改 */
  private async assertAssignmentScope(
    tx: Prisma.TransactionClient,
    assignment: { studentProfileId: string },
    scope?: OrganizationScope,
  ): Promise<void> {
    if (!scope) return
    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的指导关系组织范围')
    if (scope.kind === 'ALL') return

    const student = await tx.studentProfile.findUnique({
      where: { id: assignment.studentProfileId },
      select: { classId: true },
    })

    if (!student) throw new NotFoundException('学生档案不存在')

    assertScopeOrgUnit(scope, student.classId, '该指导关系不在授权范围内')
  }

  async revoke(
    assignmentId: string,
    reasonText: string,
    actorId: string,
    scope?: OrganizationScope,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.supervisionAssignment.findUnique({
        where: { id: assignmentId },
        select: {
          id: true,
          studentProfileId: true,
          teacherProfileId: true,
          batchId: true,
          isPrimary: true,
          source: true,
          validFrom: true,
          validUntil: true,
          assignedById: true,
        },
      })

      if (!assignment) throw new NotFoundException('指导关系不存在')

      await this.assertAssignmentScope(tx, assignment, scope)
      await this.revokeInTx(tx, assignment, 'MANUAL', reasonText, actorId)

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'supervision.assignment.revoke',
          targetType: 'SUPERVISION_ASSIGNMENT',
          targetId: assignmentId,
          scopeOrgUnitId: assignment.batchId,
          reason: reasonText,
        },
        tx,
      )

      return assignmentId
    })
  }

  /** 改派：先写历史撤销旧关系，再建立新关系，全程一个事务 */
  async reassign(
    assignmentId: string,
    input: ReassignSupervisionBody,
    actorId: string,
    scope?: OrganizationScope,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.supervisionAssignment.findUnique({
        where: { id: assignmentId },
        select: {
          id: true,
          studentProfileId: true,
          teacherProfileId: true,
          batchId: true,
          isPrimary: true,
          source: true,
          validFrom: true,
          validUntil: true,
          assignedById: true,
        },
      })

      if (!current) throw new NotFoundException('指导关系不存在')

      await this.assertAssignmentScope(tx, current, scope)
      if (current.teacherProfileId === input.teacherProfileId) {
        throw new BadRequestException('新指导教师与原教师相同')
      }

      // 先撤销旧关系再校验新关系；事务保证校验失败时撤销也会回滚
      await this.revokeInTx(tx, current, 'REASSIGNED', input.reason, actorId)

      await this.assertAssignable(
        {
          studentProfileId: current.studentProfileId,
          teacherProfileId: input.teacherProfileId,
          batchId: current.batchId,
          isPrimary: current.isPrimary,
        },
        tx,
        true,
        scope,
      )

      const created = await tx.supervisionAssignment.create({
        data: {
          studentProfileId: current.studentProfileId,
          teacherProfileId: input.teacherProfileId,
          batchId: current.batchId,
          isPrimary: current.isPrimary,
          source: input.source as SupervisionSource,
          assignedById: actorId,
          createdById: actorId,
        },
        select: {
          id: true,
          studentProfileId: true,
          teacherProfileId: true,
          batchId: true,
          isPrimary: true,
          source: true,
        },
      })

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'supervision.assignment.reassign',
          targetType: 'SUPERVISION_ASSIGNMENT',
          targetId: created.id,
          scopeOrgUnitId: current.batchId,
          reason: input.reason,
          after: {
            fromTeacherProfileId: current.teacherProfileId,
            toTeacherProfileId: input.teacherProfileId,
          },
        },
        tx,
      )

      return created
    })
  }

  async list(params: SupervisionQuery, scope: OrganizationScope) {
    const where: Prisma.SupervisionAssignmentWhereInput = {
      ...supervisionScopeWhere(scope),
      ...(params.batchId ? { batchId: params.batchId } : {}),
      ...(params.studentProfileId ? { studentProfileId: params.studentProfileId } : {}),
      ...(params.teacherProfileId ? { teacherProfileId: params.teacherProfileId } : {}),
      ...(params.isPrimary ? { isPrimary: params.isPrimary === 'true' } : {}),
    }

    return paginate(
      params,
      (args) =>
        this.prisma.supervisionAssignment.findMany({
          where,
          include: {
            studentProfile: { select: { studentNo: true, name: true } },
            teacherProfile: { select: { teacherNo: true } },
          },
          orderBy: { createdAt: 'desc' },
          ...args,
        }),
      () => this.prisma.supervisionAssignment.count({ where }),
    )
  }

  async listHistory(params: SupervisionQuery, scope: OrganizationScope) {
    const where: Prisma.SupervisionAssignmentHistoryWhereInput = {
      ...supervisionHistoryScopeWhere(scope),
      ...(params.batchId ? { batchId: params.batchId } : {}),
      ...(params.studentProfileId ? { studentProfileId: params.studentProfileId } : {}),
      ...(params.teacherProfileId ? { teacherProfileId: params.teacherProfileId } : {}),
      ...(params.isPrimary ? { isPrimary: params.isPrimary === 'true' } : {}),
    }

    return paginate(
      params,
      (args) =>
        this.prisma.supervisionAssignmentHistory.findMany({
          where,
          orderBy: { revokedAt: 'desc' },
          ...args,
        }),
      () => this.prisma.supervisionAssignmentHistory.count({ where }),
    )
  }
}
