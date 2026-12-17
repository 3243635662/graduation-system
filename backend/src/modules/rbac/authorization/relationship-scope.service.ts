import { ForbiddenException, Injectable } from '@nestjs/common'

import { PrismaService } from '../../../prisma/prisma.service.js'
import { OrganizationService } from '../organizations/organization.service.js'
import { PermissionService } from './permission.service.js'

/**
 * 关系型（ASSIGNED / SELF）数据范围。
 *
 * 与 OrganizationScopeService 的区别：后者返回组织子树，本服务返回「可访问的用户集合」。
 * 毕业论文（设计）模块需要按学生主体授权（导师看自己学生、学生看自己、评阅人看分配材料），
 * 因此把主体解析集中在这里，避免每个业务模块各自拼接关系条件。
 *
 * 始终按「权限 + 有效角色分配」成对计算，不合并用户无关角色的范围。
 */
export type SubjectScope =
  | { kind: 'ALL' }
  | { kind: 'SUBJECTS'; userIds: string[] }
  | { kind: 'NONE' }

@Injectable()
export class RelationshipScopeService {
  constructor(
    private readonly permissionService: PermissionService,
    private readonly organizationService: OrganizationService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * 解析某权限下当前用户可访问的学生/人员主体。
   *
   * - GLOBAL：全部主体
   * - SELF：仅本人
   * - ASSIGNED：当前有效的师生指导关系中的学生
   * - SCHOOL/DEPARTMENT/MAJOR/CLASS：该组织子树内的学生与教职工
   */
  async resolve(
    userId: string,
    permissionCode: string,
    now: Date = new Date(),
  ): Promise<SubjectScope> {
    const assignments = await this.permissionService.findPermissionAssignments(
      userId,
      permissionCode,
    )

    if (assignments.length === 0) return { kind: 'NONE' }

    const subjects = new Set<string>()
    let global = false

    for (const assignment of assignments) {
      if (assignment.dataScope === 'GLOBAL') {
        global = true

        continue
      }

      if (assignment.dataScope === 'SELF') {
        subjects.add(userId)

        continue
      }

      if (assignment.dataScope === 'ASSIGNED') {
        for (const studentUserId of await this.assignedStudentUserIds(userId, now)) {
          subjects.add(studentUserId)
        }

        continue
      }

      if (!assignment.scopeOrgUnitId) continue

      const subtreeIds = await this.organizationService.getSubtreeIds(assignment.scopeOrgUnitId)

      if (subtreeIds.length === 0) continue

      const [students, staff] = await Promise.all([
        this.prisma.studentProfile.findMany({
          where: { classId: { in: subtreeIds }, userId: { not: null } },
          select: { userId: true },
        }),
        this.prisma.personnelProfile.findMany({
          where: { primaryOrganizationUnitId: { in: subtreeIds } },
          select: { userId: true },
        }),
      ])

      for (const row of students) if (row.userId) subjects.add(row.userId)
      for (const row of staff) subjects.add(row.userId)
    }

    if (global) return { kind: 'ALL' }
    if (subjects.size === 0) return { kind: 'NONE' }

    return { kind: 'SUBJECTS', userIds: [...subjects] }
  }

  /** 列表查询条件：返回 User.id 的 in 过滤；ALL 不过滤 */
  toUserFilter(scope: SubjectScope): { id: { in: string[] } } | undefined {
    if (scope.kind === 'ALL') return undefined
    if (scope.kind === 'NONE') return { id: { in: [] } }

    return { id: { in: scope.userIds } }
  }

  /** 单主体访问校验：失败关闭 */
  assertSubjectAccess(scope: SubjectScope, subjectUserId: string): void {
    if (scope.kind === 'ALL') return

    if (scope.kind === 'NONE' || !scope.userIds.includes(subjectUserId)) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有访问该学生毕业设计数据的权限',
      })
    }
  }

  private async assignedStudentUserIds(teacherUserId: string, now: Date): Promise<string[]> {
    const rows = await this.prisma.supervisionAssignment.findMany({
      where: {
        teacherProfile: { personnelProfile: { userId: teacherUserId } },
        validFrom: { lte: now },
        OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      },
      select: { studentProfile: { select: { userId: true } } },
    })

    return rows.flatMap((row) => (row.studentProfile.userId ? [row.studentProfile.userId] : []))
  }
}
