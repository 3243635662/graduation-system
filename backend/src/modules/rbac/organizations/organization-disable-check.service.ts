import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'

import type { Prisma } from '../../../../generated/prisma/client.js'
import type { OrganizationStatus, OrganizationType } from '../../../../generated/prisma/client.js'
import { effectiveRelationWhere } from '../../../common/utils/effective-relation.util.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import type {
  OrganizationDisableWarning,
  OrganizationDisableWarningCode,
} from './organization.types.js'

/** 可复用的数据库客户端：普通调用用 PrismaService，停用事务内用 TransactionClient */
export type OrganizationDbClient = Prisma.TransactionClient | PrismaService

/** 子树节点最小字段 */
interface SubtreeNode {
  id: string
  type: OrganizationType
  status: OrganizationStatus
}

/** 停用检查结果 */
export interface OrganizationDisableInspection {
  /** 含自身的整棵子树 */
  subtree: SubtreeNode[]
  /** 子树中的班级 id（停用学生保护与警告统计范围） */
  classIds: string[]
  /** 停用后仍保留的有效关系 */
  warnings: OrganizationDisableWarning[]
}

const WARNING_LABEL: Record<OrganizationDisableWarningCode, string> = {
  TEACHER_CLASS_DUTY: '有效班主任任职',
  COUNSELOR_ASSIGNMENT: '有效辅导员分配',
  CLASS_COORDINATOR: '有效协管员授权',
  COORDINATOR_OVERRIDE: '有效协管资格特殊授权',
}

/**
 * 组织停用前置检查
 *
 * 规则（按顺序）：
 * 1. 子树中不得存在 ACTIVE 下级组织（所有层级，不只是直接子节点），不允许级联停用；
 * 2. 子树中不得存在 ACTIVE / SUSPENDED 学生（覆盖整个子树的班级，防止先停班级绕过保护）；
 * 3. 有效班主任任职、辅导员分配、协管员授权、协管资格特殊授权允许保留，
 *    但必须在响应中给出警告与条数，绝不自动撤销或删除任何历史记录。
 *
 * 有效性条件统一来自 effectiveRelationWhere，与任职列表、协管资格服务保持一致；
 * UserRole 撤销即删除行，因此只按 validFrom / validUntil 判断。
 */
@Injectable()
export class OrganizationDisableCheckService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 检查目标组织是否允许停用；不允许时抛出 409。
   *
   * 调用方必须已把「检查 + 状态更新」放进同一个事务，
   * 并对目标行与子树行加锁（见 OrganizationService.update）。
   */
  async inspect(
    rootId: string,
    client: OrganizationDbClient = this.prisma,
  ): Promise<OrganizationDisableInspection> {
    const subtree = await this.collectSubtree(rootId, client)
    const classIds = subtree.filter((node) => node.type === 'CLASS').map((node) => node.id)

    const activeDescendants = subtree.filter(
      (node) => node.id !== rootId && node.status === 'ACTIVE',
    )

    if (activeDescendants.length > 0) {
      throw new ConflictException({
        code: 40900,
        data: {
          reason: 'ACTIVE_DESCENDANTS',
          activeDescendants: activeDescendants.length,
        },
        message: `存在 ${activeDescendants.length} 个启用状态的下级组织，请先停用这些下级组织后再停用当前节点`,
      })
    }

    const studentCounts = await this.countStudents(client, classIds)

    if (studentCounts.active + studentCounts.suspended > 0) {
      throw new ConflictException({
        code: 40900,
        data: {
          reason: 'STUDENTS_IN_CLASSES',
          activeStudents: studentCounts.active,
          suspendedStudents: studentCounts.suspended,
          totalStudents: studentCounts.active + studentCounts.suspended,
        },
        message:
          `该组织下有 ${studentCounts.active + studentCounts.suspended} 名在读学生` +
          `（在读 ${studentCounts.active} 人、休学 ${studentCounts.suspended} 人），` +
          '请先完成学生分流后再停用',
      })
    }

    return {
      subtree,
      classIds,
      warnings: await this.collectWarnings(client, classIds),
    }
  }

  /** 子树（含自身），不按状态过滤：停用检查必须看到全部后代 */
  async collectSubtree(
    rootId: string,
    client: OrganizationDbClient = this.prisma,
  ): Promise<SubtreeNode[]> {
    const root = await client.organizationUnit.findUnique({
      where: { id: rootId },
      select: { id: true, type: true, status: true },
    })

    if (!root) throw new NotFoundException('组织节点不存在')

    const subtree: SubtreeNode[] = [root]
    const seen = new Set<string>([root.id])
    let frontier = [root.id]

    while (frontier.length > 0) {
      const rows: SubtreeNode[] = await client.organizationUnit.findMany({
        where: { parentId: { in: frontier } },
        select: { id: true, type: true, status: true },
      })

      frontier = []

      for (const row of rows) {
        if (seen.has(row.id)) continue

        seen.add(row.id)
        subtree.push(row)
        frontier.push(row.id)
      }
    }

    return subtree
  }

  /**
   * 在读学生统计：只统计 ACTIVE 与 SUSPENDED
   *
   * 已毕业（GRADUATED）与已退学（WITHDRAWN）不阻止停用，
   * 否则历史班级将永远无法归档。
   */
  private async countStudents(
    client: OrganizationDbClient,
    classIds: string[],
  ): Promise<{ active: number; suspended: number }> {
    if (classIds.length === 0) return { active: 0, suspended: 0 }

    const [active, suspended] = await Promise.all([
      client.studentProfile.count({
        where: { classId: { in: classIds }, enrollmentStatus: 'ACTIVE' },
      }),
      client.studentProfile.count({
        where: { classId: { in: classIds }, enrollmentStatus: 'SUSPENDED' },
      }),
    ])

    return { active, suspended }
  }

  /** 统计停用后仍保留的有效关系，只返回条数大于 0 的项 */
  private async collectWarnings(
    client: OrganizationDbClient,
    classIds: string[],
  ): Promise<OrganizationDisableWarning[]> {
    if (classIds.length === 0) return []

    const now = new Date()

    const [duties, counselors, overrides, coordinators] = await Promise.all([
      client.teacherClassDuty.count({
        where: { classId: { in: classIds }, ...effectiveRelationWhere(now) },
      }),
      client.counselorClassAssignment.count({
        where: { classId: { in: classIds }, ...effectiveRelationWhere(now) },
      }),
      client.coordinatorQualificationOverride.count({
        where: { classId: { in: classIds }, ...effectiveRelationWhere(now) },
      }),
      // UserRole 没有 revokedAt：撤销即删除当前行，过期由时间窗判断
      client.userRole.count({
        where: {
          scopeOrgUnitId: { in: classIds },
          validFrom: { lte: now },
          OR: [{ validUntil: null }, { validUntil: { gt: now } }],
          role: { code: 'CLASS_COORDINATOR', status: 'ACTIVE' },
        },
      }),
    ])

    return (
      [
        ['TEACHER_CLASS_DUTY', duties],
        ['COUNSELOR_ASSIGNMENT', counselors],
        ['CLASS_COORDINATOR', coordinators],
        ['COORDINATOR_OVERRIDE', overrides],
      ] as Array<[OrganizationDisableWarningCode, number]>
    )
      .filter(([, count]) => count > 0)
      .map(([code, count]) => ({ code, label: WARNING_LABEL[code], count }))
  }
}
