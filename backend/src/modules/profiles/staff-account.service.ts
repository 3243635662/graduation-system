import { randomBytes } from 'node:crypto'

import { RoleCode } from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common'
import * as argon2 from 'argon2'

import type { Prisma } from '../../../generated/prisma/client.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { MenuCacheInvalidatorService } from '../menus/menu-cache-invalidator.service.js'
import { OrganizationService } from '../rbac/organizations/organization.service.js'

/** 教职工身份类型：只有 TEACHER 会建立教师档案并授予 TEACHER 角色 */
export type StaffKind = 'TEACHER' | 'COUNSELOR' | 'STAFF'

export interface CreateStaffAccountInput {
  employeeNo: string
  name: string
  email: string
  primaryOrganizationUnitId: string
  kind: StaffKind
  positionName?: string | null
  teacherNo?: string | null
  title?: string | null
}

/** 允许作为正式组织归属的节点类型，与工作人员档案契约一致 */
const PRIMARY_ORGANIZATION_TYPES = new Set(['SCHOOL', 'DEPARTMENT', 'MAJOR'])

/**
 * 学校统一创建教职工账号。
 *
 * - 账号由学校预建，工号为登录标识，邮箱用于收取激活码并由本人设置密码；
 * - 只有教师建立 TeacherProfile 并授予 TEACHER，辅导员/行政人员不建教师档案；
 * - 岗位名称不参与角色推断，管理员角色必须走独立授权流程；
 * - 账号创建时不建立任何指导/负责班级关系，业务关系后续单独维护。
 */
@Injectable()
export class StaffAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizationService: OrganizationService,
    private readonly menuCacheInvalidator: MenuCacheInvalidatorService,
    private readonly audit: AuditService,
  ) {}

  async create(input: CreateStaffAccountInput, actorId: string, tx?: Prisma.TransactionClient) {
    const employeeNo = input.employeeNo.trim()
    const client = tx ?? this.prisma

    const unit = await this.organizationService.findById(input.primaryOrganizationUnitId)

    if (!PRIMARY_ORGANIZATION_TYPES.has(unit.type) || unit.status !== 'ACTIVE') {
      throw new BadRequestException('正式组织归属必须是启用的学校 / 院系 / 专业节点')
    }

    const existing = await client.personnelProfile.findUnique({
      where: { employeeNo },
      select: { id: true },
    })

    if (existing) throw new ConflictException('该工号已存在工作人员档案')

    const teacherNo = input.kind === 'TEACHER' ? input.teacherNo?.trim() || employeeNo : null

    if (teacherNo) {
      const duplicatedTeacher = await client.teacherProfile.findUnique({
        where: { teacherNo },
        select: { id: true },
      })

      if (duplicatedTeacher) throw new ConflictException('该教师工号已存在')
    }

    const teacherRole =
      input.kind === 'TEACHER'
        ? await client.role.findUnique({
            where: { code: RoleCode.TEACHER },
            select: { id: true, status: true },
          })
        : null

    if (input.kind === 'TEACHER' && (!teacherRole || teacherRole.status !== 'ACTIVE')) {
      throw new InternalServerErrorException('TEACHER 角色模板未初始化或已停用')
    }

    // 账号激活前不提供可登录密码；随机哈希只是满足数据库字段要求，激活时由本人设置新密码。
    const passwordHash = await argon2.hash(randomBytes(32).toString('base64url'))

    const createAccount = async (db: Prisma.TransactionClient) => {
      const user = await db.user.create({
        data: {
          email: input.email.trim().toLowerCase(),
          realName: input.name.trim(),
          passwordHash,
          status: 'ACTIVE',
          createdById: actorId,
        },
        select: { id: true, realName: true },
      })

      if (teacherRole) {
        await db.userRole.create({
          data: {
            userId: user.id,
            roleId: teacherRole.id,
            scopeKey: 'GLOBAL',
            assignedById: actorId,
            createdById: actorId,
          },
        })
      }

      const personnelProfile = await db.personnelProfile.create({
        data: {
          userId: user.id,
          employeeNo,
          activationCodeHash: null,
          primaryOrganizationUnitId: input.primaryOrganizationUnitId,
          positionName: input.positionName?.trim() || null,
          createdById: actorId,
          updatedById: actorId,
        },
        select: { id: true, userId: true, employeeNo: true },
      })

      const teacherProfile = teacherRole
        ? await db.teacherProfile.create({
            data: {
              personnelProfileId: personnelProfile.id,
              teacherNo: teacherNo!,
              title: input.title?.trim() || null,
              createdById: actorId,
              updatedById: actorId,
            },
            select: { id: true, teacherNo: true },
          })
        : null

      return { user, personnelProfile, teacherProfile }
    }

    const created = tx
      ? await createAccount(tx)
      : await this.menuCacheInvalidator.commitThenInvalidate('staff-account.create', () =>
          this.prisma.$transaction(createAccount),
        )

    await this.audit.record(
      {
        actor: { type: 'USER', userId: actorId },
        action: 'personnel.account.create',
        targetType: 'USER',
        targetId: created.user.id,
        scopeOrgUnitId: input.primaryOrganizationUnitId,
        after: {
          employeeNo,
          kind: input.kind,
          roleCode: teacherRole ? RoleCode.TEACHER : null,
        },
      },
      tx,
    )

    return created
  }
}
