import { RoleCode } from '@graduation/shared'
import { Injectable } from '@nestjs/common'

import type {
  EmploymentStatus,
  ImportType,
  OrganizationType,
  Prisma,
} from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { StaffAccountService, type StaffKind } from '../../profiles/staff-account.service.js'
import { RoleAssignmentsService } from '../../rbac/assignments/role-assignments.service.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportPreviewContext,
  ImportRowVerdict,
} from '../import-handler.js'

const EMPLOYEE_NO = /^[A-Za-z0-9_-]{1,32}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** kind 用中文文案，避免导入表出现内部枚举值 */
const KIND_LABELS: Readonly<Record<string, StaffKind>> = {
  教师: 'TEACHER',
  辅导员: 'COUNSELOR',
  工作人员: 'STAFF',
  行政人员: 'STAFF',
  TEACHER: 'TEACHER',
  COUNSELOR: 'COUNSELOR',
  STAFF: 'STAFF',
}

/**
 * 教职工 CSV 的「岗位」列恢复岗位→角色映射。
 * 只保留三类明确的管理岗位，其他岗位（含教师/辅导员）不由此产生授权。
 */
const POSITION_ROLES: Readonly<Record<string, RoleCode>> = {
  学校管理员: RoleCode.SCHOOL_ADMIN,
  院系管理员: RoleCode.DEPARTMENT_ADMIN,
  学院管理员: RoleCode.DEPARTMENT_ADMIN,
  专业管理员: RoleCode.MAJOR_ADMIN,
}

const ROLE_SCOPE_TYPE: Readonly<Partial<Record<RoleCode, OrganizationType>>> = {
  [RoleCode.SCHOOL_ADMIN]: 'SCHOOL',
  [RoleCode.DEPARTMENT_ADMIN]: 'DEPARTMENT',
  [RoleCode.MAJOR_ADMIN]: 'MAJOR',
}

const ROLE_SCOPE_LABEL: Readonly<Partial<Record<RoleCode, string>>> = {
  [RoleCode.SCHOOL_ADMIN]: '学校',
  [RoleCode.DEPARTMENT_ADMIN]: '院系',
  [RoleCode.MAJOR_ADMIN]: '专业',
}

const EMPLOYMENT_STATUS_LABELS: Readonly<Record<string, EmploymentStatus>> = {
  在职: 'ACTIVE',
  休假: 'ON_LEAVE',
  离职: 'LEFT',
  ACTIVE: 'ACTIVE',
  ON_LEAVE: 'ON_LEAVE',
  LEFT: 'LEFT',
}

/** 由本表全权管理的角色；其余角色（如协管员、学生）不受覆盖导入影响 */
const ROSTER_MANAGED_ROLES = new Set<string>([
  RoleCode.TEACHER,
  RoleCode.SCHOOL_ADMIN,
  RoleCode.DEPARTMENT_ADMIN,
  RoleCode.MAJOR_ADMIN,
])

function inferAdminRole(positionName: string | null): RoleCode | null {
  if (!positionName) return null

  return POSITION_ROLES[positionName] ?? null
}

function readEmploymentStatus(value: string | null): EmploymentStatus | null {
  if (!value) return null

  return EMPLOYMENT_STATUS_LABELS[value] ?? EMPLOYMENT_STATUS_LABELS[value.toUpperCase()] ?? null
}

interface PersonnelRowData {
  employeeNo: string | null
  name: string | null
  email: string | null
  organizationCode: string | null
  rawKind: string | null
  kind: StaffKind | null
  positionName: string | null
  teacherNo: string | null
  title: string | null
  rawEmploymentStatus: string | null
  employmentStatus: EmploymentStatus | null
}

function readText(n: Record<string, unknown>, key: string): string | null {
  const value = n[key]

  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number') return String(value)

  return null
}

function readRow(row: GenericParsedRow): PersonnelRowData {
  const n = row.normalized
  const rawKind = readText(n, 'kind')
  const kind = rawKind ? (KIND_LABELS[rawKind] ?? KIND_LABELS[rawKind.toUpperCase()] ?? null) : null

  const rawEmploymentStatus = readText(n, 'employmentStatus')

  return {
    employeeNo: readText(n, 'employeeNo'),
    name: readText(n, 'name'),
    email: readText(n, 'email')?.toLowerCase() ?? null,
    organizationCode: readText(n, 'organizationCode'),
    rawKind,
    kind,
    positionName: readText(n, 'positionName'),
    teacherNo: readText(n, 'teacherNo'),
    title: readText(n, 'title'),
    rawEmploymentStatus,
    employmentStatus: readEmploymentStatus(rawEmploymentStatus),
  }
}

/**
 * 教职工名单导入（涵盖教师、辅导员与工作人员）。
 *
 * - 新建账号由 StaffAccountService 统一创建，按人员类型与岗位授予对应角色；
 * - 已存在工号默认只补授缺失的管理员角色；
 * - 开启「覆盖已存在」后，按表格更新用户/人员/教师档案，并以表为准增删本表管理的角色。
 */
@Injectable()
export class PersonnelRosterHandler implements ImportHandler {
  readonly type: ImportType = 'PERSONNEL_ROSTER'
  readonly requiresBatch = false

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'employeeNo', header: '工号', aliases: ['人员工号', 'employeeNo'], required: true },
    { key: 'name', header: '姓名', aliases: ['realName', 'name'], required: true },
    { key: 'email', header: '邮箱', aliases: ['email', '电子邮箱'], required: true },
    {
      key: 'organizationCode',
      header: '组织编码',
      aliases: ['所属组织编码', '院系编码', 'organizationCode'],
      required: true,
    },
    {
      key: 'kind',
      header: '人员类型',
      aliases: ['身份', '类型', 'kind'],
      required: true,
    },
    { key: 'positionName', header: '岗位', aliases: ['岗位名称', '职务', 'positionName'] },
    { key: 'teacherNo', header: '教师工号', aliases: ['教师编号', 'teacherNo'] },
    { key: 'title', header: '职称', aliases: ['title'] },
    {
      key: 'employmentStatus',
      header: '任职状态',
      aliases: ['状态', 'employmentStatus'],
    },
  ]

  readonly guideLines = [
    '人员类型填写：教师 / 辅导员 / 工作人员；任职状态可选：在职 / 休假 / 离职（留空默认在职）',
    '邮箱必须填写本人可收信的地址；工号用于登录，激活码发送到该邮箱，首次进入时自行设置密码',
    '只有教师会授予 TEACHER 并建立教师档案（可填教师工号与职称，教师工号留空默认同工号）',
    '岗位填写「学校管理员 / 院系管理员（学院管理员）/ 专业管理员」时，导入即授予对应角色；组织编码必须是相应类型的启用节点',
    '已存在工号默认跳过建号但补授缺失角色；勾选「覆盖已存在」后按表格更新档案，并以表为准增删教师/管理员角色',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffAccounts: StaffAccountService,
    private readonly roleAssignments: RoleAssignmentsService,
  ) {}

  /**
   * 匹配正式组织节点（学校 / 院系 / 专业）：
   * 优先按组织编码精确匹配；若未命中，兼容带批次后缀的前缀匹配。
   */
  private async resolveOrganization(code: string) {
    const exact = await this.prisma.organizationUnit.findFirst({
      where: {
        code,
        status: 'ACTIVE',
        type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR'] },
      },
      select: { id: true, type: true },
    })

    if (exact) return exact

    return this.prisma.organizationUnit.findFirst({
      where: {
        code: { startsWith: `${code}-` },
        status: 'ACTIVE',
        type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR'] },
      },
      select: { id: true, type: true },
    })
  }

  async validatePreview(
    rows: GenericParsedRow[],
    context: ImportPreviewContext,
  ): Promise<ImportRowVerdict[]> {
    const overwrite = context.overwriteExisting === true
    const invalid = (errorCode: string, errorMessage: string): ImportRowVerdict => ({
      status: 'INVALID',
      errorCode,
      errorMessage,
      entityId: null,
    })

    // 批量预加载，避免逐行 N+1 查询
    const parsedRows = rows.map(readRow)
    const employeeNos = [
      ...new Set(parsedRows.map((item) => item.employeeNo).filter((v): v is string => Boolean(v))),
    ]
    const teacherNos = [
      ...new Set(
        parsedRows
          .filter((item) => item.kind === 'TEACHER')
          .map((item) => item.teacherNo || item.employeeNo)
          .filter((v): v is string => Boolean(v)),
      ),
    ]
    const emails = [
      ...new Set(parsedRows.map((item) => item.email).filter((v): v is string => Boolean(v))),
    ]

    const [existingPersonnel, existingTeachers, activeOrgs, existingUsers] = await Promise.all([
      employeeNos.length > 0
        ? this.prisma.personnelProfile.findMany({
            where: { employeeNo: { in: employeeNos } },
            select: {
              id: true,
              employeeNo: true,
              userId: true,
              teacherProfile: { select: { teacherNo: true } },
            },
          })
        : Promise.resolve([]),
      teacherNos.length > 0
        ? this.prisma.teacherProfile.findMany({
            where: { teacherNo: { in: teacherNos } },
            select: { id: true, teacherNo: true, personnelProfileId: true },
          })
        : Promise.resolve([]),
      this.prisma.organizationUnit.findMany({
        where: {
          status: 'ACTIVE',
          type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR'] },
        },
        select: { id: true, code: true, type: true },
      }),
      emails.length > 0
        ? this.prisma.user.findMany({
            where: { email: { in: emails } },
            select: { id: true, email: true },
          })
        : Promise.resolve([]),
    ])

    const existingEmployeeMap = new Map(existingPersonnel.map((p) => [p.employeeNo, p]))
    const existingTeacherMap = new Map(existingTeachers.map((t) => [t.teacherNo, t]))
    const existingEmailMap = new Map(
      existingUsers.map((user) => [user.email?.toLowerCase() ?? '', user.id]),
    )

    const matchOrg = (code: string) =>
      activeOrgs.find((o) => o.code === code) ??
      activeOrgs.find((o) => o.code.startsWith(`${code}-`)) ??
      null

    const seenEmployees = new Set<string>()
    const seenTeachers = new Set<string>()
    const seenEmails = new Set<string>()
    const verdicts: ImportRowVerdict[] = []

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!

      if (row.parseError) {
        verdicts.push(invalid(row.parseError.code, row.parseError.message))
        continue
      }

      const data = parsedRows[index]!

      if (!data.employeeNo || !EMPLOYEE_NO.test(data.employeeNo)) {
        verdicts.push(invalid('EMPLOYEE_NO_INVALID', `第 ${row.rowNumber} 行工号格式非法`))
        continue
      }

      if (!data.name) {
        verdicts.push(invalid('NAME_REQUIRED', `第 ${row.rowNumber} 行缺少姓名`))
        continue
      }

      if (!data.organizationCode) {
        verdicts.push(invalid('ORGANIZATION_REQUIRED', `第 ${row.rowNumber} 行缺少组织编码`))
        continue
      }

      if (!data.kind) {
        verdicts.push(
          invalid(
            'KIND_INVALID',
            `第 ${row.rowNumber} 行人员类型无效（请填写：教师 / 辅导员 / 工作人员）`,
          ),
        )
        continue
      }

      if (seenEmployees.has(data.employeeNo)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行工号在文件内重复`))
        continue
      }

      seenEmployees.add(data.employeeNo)

      const organization = matchOrg(data.organizationCode)
      const adminRole = inferAdminRole(data.positionName)

      if (adminRole && organization && organization.type !== ROLE_SCOPE_TYPE[adminRole]) {
        verdicts.push(
          invalid(
            'POSITION_ROLE_SCOPE_MISMATCH',
            `第 ${row.rowNumber} 行岗位「${data.positionName}」只能绑定${ROLE_SCOPE_LABEL[adminRole]}级组织，当前组织编码「${data.organizationCode}」不匹配`,
          ),
        )
        continue
      }

      const existing = existingEmployeeMap.get(data.employeeNo)

      if (existing && !overwrite) {
        verdicts.push({
          status: 'EXISTING',
          errorCode: null,
          errorMessage: '该工号已存在档案，跳过建号；仍会按岗位补授管理员角色',
          entityId: existing.id,
        })
        continue
      }

      if (data.rawEmploymentStatus && !data.employmentStatus) {
        verdicts.push(
          invalid(
            'EMPLOYMENT_STATUS_INVALID',
            `第 ${row.rowNumber} 行任职状态无效（请填写：在职 / 休假 / 离职）`,
          ),
        )
        continue
      }

      if (!data.email || !EMAIL.test(data.email)) {
        verdicts.push(invalid('EMAIL_INVALID', `第 ${row.rowNumber} 行缺少有效邮箱`))
        continue
      }

      const emailOwnerId = existingEmailMap.get(data.email)

      if (emailOwnerId && emailOwnerId !== existing?.userId) {
        verdicts.push(invalid('EMAIL_EXISTS', `第 ${row.rowNumber} 行邮箱已被其他账号使用`))
        continue
      }

      if (seenEmails.has(data.email)) {
        verdicts.push(invalid('EMAIL_DUPLICATE', `第 ${row.rowNumber} 行邮箱在文件内重复`))
        continue
      }
      seenEmails.add(data.email)

      if (!organization) {
        verdicts.push(
          invalid(
            'ORGANIZATION_INVALID',
            `第 ${row.rowNumber} 行组织编码「${data.organizationCode}」无效或不是启用状态的学校/院系/专业`,
          ),
        )
        continue
      }

      if (data.kind === 'TEACHER') {
        const effectiveTeacherNo = data.teacherNo || data.employeeNo

        if (!EMPLOYEE_NO.test(effectiveTeacherNo)) {
          verdicts.push(invalid('TEACHER_NO_INVALID', `第 ${row.rowNumber} 行教师工号格式非法`))
          continue
        }

        if (seenTeachers.has(effectiveTeacherNo)) {
          verdicts.push(
            invalid('TEACHER_NO_DUPLICATE', `第 ${row.rowNumber} 行教师工号在文件内重复`),
          )
          continue
        }

        seenTeachers.add(effectiveTeacherNo)

        const teacherOwner = existingTeacherMap.get(effectiveTeacherNo)

        if (
          teacherOwner &&
          (existing === undefined || teacherOwner.personnelProfileId !== existing.id)
        ) {
          verdicts.push(
            invalid(
              'TEACHER_NO_EXISTS',
              `第 ${row.rowNumber} 行教师工号「${effectiveTeacherNo}」已被占用`,
            ),
          )
          continue
        }
      }

      verdicts.push({
        status: existing ? 'EXISTING' : 'VALID',
        errorCode: null,
        errorMessage: existing ? '该工号已存在档案，覆盖模式下将更新档案与角色' : null,
        entityId: existing?.id ?? null,
      })
    }

    return verdicts
  }

  /** 按表格计算本表应管理的角色集合 */
  private desiredRoles(data: PersonnelRowData): Set<RoleCode> {
    const roles = new Set<RoleCode>()

    if (data.kind === 'TEACHER') roles.add(RoleCode.TEACHER)

    const adminRole = inferAdminRole(data.positionName)

    if (adminRole) roles.add(adminRole)

    return roles
  }

  private async grantRoleIfMissing(
    db: Prisma.TransactionClient,
    userId: string,
    roleCode: RoleCode,
    scopeOrgUnitId: string | null,
    actorId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const role = await db.role.findUnique({
      where: { code: roleCode },
      select: { id: true },
    })

    if (!role) return

    const scopeKey = scopeOrgUnitId ?? 'GLOBAL'
    const current = await db.userRole.findFirst({
      where: { userId, roleId: role.id, scopeKey },
      select: { id: true },
    })

    if (current) return

    await this.roleAssignments.assign(
      actorId,
      { userId, roleCode, scopeOrgUnitId, validUntil: null },
      tx,
    )
  }

  /** 以表为准同步本表管理的角色：多则写历史后撤销，少则补齐 */
  private async reconcileRoles(
    db: Prisma.TransactionClient,
    userId: string,
    desired: Set<RoleCode>,
    organizationId: string,
    actorId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const currentRows = await db.userRole.findMany({
      where: { userId, role: { code: { in: [...ROSTER_MANAGED_ROLES] } } },
      select: { id: true, role: { select: { code: true } }, scopeOrgUnitId: true },
    })

    for (const row of currentRows) {
      const code = row.role.code as RoleCode
      const expectedScope = code === RoleCode.TEACHER ? null : organizationId
      const keep = desired.has(code) && row.scopeOrgUnitId === expectedScope

      if (!keep) await this.roleAssignments.revoke(actorId, row.id, tx)
    }

    for (const code of desired) {
      await this.grantRoleIfMissing(
        db,
        userId,
        code,
        code === RoleCode.TEACHER ? null : organizationId,
        actorId,
        tx,
      )
    }
  }

  private async overwriteExistingPersonnel(
    db: Prisma.TransactionClient,
    personnel: {
      id: string
      userId: string
      teacherProfile: { id: string; teacherNo: string } | null
    },
    data: PersonnelRowData,
    organizationId: string,
    actorId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    await db.user.update({
      where: { id: personnel.userId },
      data: { realName: data.name!, email: data.email! },
    })

    await db.personnelProfile.update({
      where: { id: personnel.id },
      data: {
        primaryOrganizationUnitId: organizationId,
        positionName: data.positionName ?? null,
        ...(data.employmentStatus ? { status: data.employmentStatus } : {}),
      },
    })

    if (data.kind === 'TEACHER') {
      const teacherNo = data.teacherNo || data.employeeNo!
      const teacherStatus = data.employmentStatus ?? 'ACTIVE'

      if (personnel.teacherProfile) {
        await db.teacherProfile.update({
          where: { id: personnel.teacherProfile.id },
          data: { teacherNo, title: data.title ?? null, status: teacherStatus },
        })
      } else {
        await db.teacherProfile.create({
          data: {
            personnelProfileId: personnel.id,
            teacherNo,
            title: data.title ?? null,
            status: teacherStatus,
            createdById: actorId,
            updatedById: actorId,
          },
        })
      }
    } else if (personnel.teacherProfile) {
      // 降级为工作人员时保留教师档案与历史指导关系，只标记离职并撤销 TEACHER 角色
      await db.teacherProfile.update({
        where: { id: personnel.teacherProfile.id },
        data: { status: 'LEFT' },
      })
    }

    await this.reconcileRoles(
      db,
      personnel.userId,
      this.desiredRoles(data),
      organizationId,
      actorId,
      tx,
    )
  }

  async confirm(
    rows: GenericParsedRow[],
    verdicts: ImportRowVerdict[],
    context: ImportConfirmContext,
    tx?: Prisma.TransactionClient,
  ): Promise<ImportConfirmResult> {
    let insertedRows = 0
    let updatedRows = 0
    const db = (tx ?? this.prisma) as unknown as Prisma.TransactionClient
    const overwrite = context.overwriteExisting === true

    for (let index = 0; index < rows.length; index += 1) {
      const status = verdicts[index]?.status

      // EXISTING 行不建号，但默认补角色、覆盖模式下按表格更新
      if (status !== 'VALID' && status !== 'EXISTING') continue

      const data = readRow(rows[index]!)
      const organization = await this.resolveOrganization(data.organizationCode!)

      if (!organization) continue

      if (status === 'VALID') {
        if (!data.kind) continue

        // 走统一账号创建服务，不直接写 User / UserRole / Profile
        const created = await this.staffAccounts.create(
          {
            employeeNo: data.employeeNo!,
            name: data.name!,
            email: data.email!,
            primaryOrganizationUnitId: organization.id,
            kind: data.kind,
            positionName: data.positionName,
            teacherNo: data.teacherNo,
            title: data.title,
          },
          context.actorUserId,
          ...(tx === undefined ? [] : [tx]),
        )
        insertedRows += 1

        const adminRole = inferAdminRole(data.positionName)

        if (adminRole) {
          await this.grantRoleIfMissing(
            db,
            created.user.id,
            adminRole,
            organization.id,
            context.actorUserId,
            tx,
          )
        }
      } else {
        const personnel = await db.personnelProfile.findUnique({
          where: { employeeNo: data.employeeNo! },
          select: {
            id: true,
            userId: true,
            teacherProfile: { select: { id: true, teacherNo: true } },
          },
        })

        if (!personnel) continue

        if (overwrite && data.kind) {
          await this.overwriteExistingPersonnel(
            db,
            personnel,
            data,
            organization.id,
            context.actorUserId,
            tx,
          )
          updatedRows += 1
        } else {
          const adminRole = inferAdminRole(data.positionName)

          if (adminRole) {
            await this.grantRoleIfMissing(
              db,
              personnel.userId,
              adminRole,
              organization.id,
              context.actorUserId,
              tx,
            )
          }
        }
      }
    }

    return {
      insertedRows,
      skippedRows: rows.length - insertedRows - updatedRows,
      updatedRows,
    }
  }
}
