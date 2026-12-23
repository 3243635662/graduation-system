import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../../prisma/prisma.service.js'
import type { StaffAccountService } from '../../profiles/staff-account.service.js'
import type { RoleAssignmentsService } from '../../rbac/assignments/role-assignments.service.js'
import type { GenericParsedRow } from '../generic-parser.js'
import { PersonnelRosterHandler } from './personnel-roster.handler.js'

function makeRow(rowNumber: number, normalized: Record<string, unknown>): GenericParsedRow {
  return {
    rowNumber,
    sheetName: 'PERSONNEL_ROSTER',
    raw: {},
    normalized,
    parseError: null,
  }
}

function createHarness(options?: {
  existingEmployees?: Array<{
    id: string
    employeeNo: string
    userId?: string
    teacherProfile?: { teacherNo: string } | null
  }>
  existingTeachers?: Array<{ id: string; teacherNo: string; personnelProfileId?: string }>
  existingUsers?: Array<{ id: string; email: string }>
  currentRoles?: Array<{ id: string; role: { code: string }; scopeOrgUnitId: string | null }>
  activeOrgs?: Array<{ id: string; code: string; type: string }>
}) {
  const prisma = {
    user: {
      findMany: vi.fn(async () => options?.existingUsers ?? []),
      update: vi.fn(async () => ({})),
    },
    personnelProfile: {
      findMany: vi.fn(async () => options?.existingEmployees ?? []),
      findUnique: vi.fn(async ({ where }: { where: { employeeNo: string } }) => {
        return (
          (options?.existingEmployees ?? []).find((e) => e.employeeNo === where.employeeNo) ?? null
        )
      }),
      update: vi.fn(async () => ({})),
    },
    teacherProfile: {
      findMany: vi.fn(async () => options?.existingTeachers ?? []),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    organizationUnit: {
      findMany: vi.fn(async () => options?.activeOrgs ?? []),
      findFirst: vi.fn(async ({ where }: { where: { code?: string | { startsWith: string } } }) => {
        const orgs = options?.activeOrgs ?? []
        if (typeof where.code === 'string') {
          return orgs.find((o) => o.code === where.code) ?? null
        }
        const prefix = where.code?.startsWith ?? ''
        return orgs.find((o) => o.code.startsWith(prefix)) ?? null
      }),
    },
    role: {
      findUnique: vi.fn(async ({ where }: { where: { code: string } }) => ({
        id: `role-${where.code}`,
      })),
    },
    userRole: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => options?.currentRoles ?? []),
    },
  }

  const staffAccounts = {
    create: vi.fn(async () => ({ user: { id: 'user-new' } })),
  }
  const roleAssignments = {
    assign: vi.fn(async () => ({})),
    revoke: vi.fn(async () => 'assignment-1'),
  }

  const handler = new PersonnelRosterHandler(
    prisma as unknown as PrismaService,
    staffAccounts as unknown as StaffAccountService,
    roleAssignments as unknown as RoleAssignmentsService,
  )

  return { handler, staffAccounts, roleAssignments, prisma }
}

describe('PersonnelRosterHandler', () => {
  it('支持精确组织编码匹配，区分教师与工作人员导入', async () => {
    const { handler, staffAccounts } = createHarness({
      activeOrgs: [
        { id: 'org-cs', code: 'CS', type: 'DEPARTMENT' },
        { id: 'org-root', code: 'SCHOOL-ROOT', type: 'SCHOOL' },
      ],
    })

    const rows = [
      makeRow(2, {
        employeeNo: 'T1001',
        name: '张教授',
        email: 'zhang@example.com',
        organizationCode: 'CS',
        kind: '教师',
        positionName: '骨干教师',
        teacherNo: 'T1001',
        title: '教授',
      }),
      makeRow(3, {
        employeeNo: 'S2001',
        name: '李老师',
        email: 'li@example.com',
        organizationCode: 'SCHOOL-ROOT',
        kind: '工作人员',
        positionName: '教务秘书',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'admin', batchId: null })
    expect(verdicts.every((v) => v.status === 'VALID')).toBe(true)

    const result = await handler.confirm(rows, verdicts, {
      actorUserId: 'admin',
      batchId: null,
      jobId: 'job-1',
    })

    expect(result).toEqual({ insertedRows: 2, skippedRows: 0, updatedRows: 0 })
    expect(staffAccounts.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        employeeNo: 'T1001',
        kind: 'TEACHER',
        primaryOrganizationUnitId: 'org-cs',
        teacherNo: 'T1001',
        title: '教授',
      }),
      'admin',
    )
    expect(staffAccounts.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        employeeNo: 'S2001',
        kind: 'STAFF',
        primaryOrganizationUnitId: 'org-root',
        positionName: '教务秘书',
      }),
      'admin',
    )
  })

  it('已存在工号标记 EXISTING，非法人员类型和重复教师工号标记 INVALID', async () => {
    const { handler } = createHarness({
      existingEmployees: [{ id: 'p-1', employeeNo: 'E001' }],
      existingTeachers: [{ id: 't-1', teacherNo: 'T999' }],
      activeOrgs: [{ id: 'org-cs', code: 'CS', type: 'DEPARTMENT' }],
    })

    const rows = [
      makeRow(2, {
        employeeNo: 'E001',
        name: '王五',
        email: 'wang@example.com',
        organizationCode: 'CS',
        kind: '工作人员',
      }),
      makeRow(3, {
        employeeNo: 'E002',
        name: '赵六',
        email: 'zhao@example.com',
        organizationCode: 'CS',
        kind: '未知角色',
      }),
      makeRow(4, {
        employeeNo: 'E003',
        name: '陈七',
        email: 'chen@example.com',
        organizationCode: 'CS',
        kind: '教师',
        teacherNo: 'T999',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'admin', batchId: null })

    expect(verdicts[0]?.status).toBe('EXISTING')
    expect(verdicts[1]?.errorCode).toBe('KIND_INVALID')
    expect(verdicts[2]?.errorCode).toBe('TEACHER_NO_EXISTS')
  })

  it('岗位为院系管理员时，新建账号同步授予 DEPARTMENT_ADMIN', async () => {
    const { handler, roleAssignments } = createHarness({
      activeOrgs: [{ id: 'org-acct', code: 'ACCT', type: 'DEPARTMENT' }],
    })
    const rows = [
      makeRow(2, {
        employeeNo: 'EMP0001',
        name: '宋宇轩',
        email: 'song@example.com',
        organizationCode: 'ACCT',
        kind: '工作人员',
        positionName: '院系管理员',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'admin', batchId: null })
    expect(verdicts[0]?.status).toBe('VALID')

    await handler.confirm(rows, verdicts, {
      actorUserId: 'admin',
      batchId: null,
      jobId: 'job-1',
    })

    expect(roleAssignments.assign).toHaveBeenCalledWith(
      'admin',
      {
        userId: 'user-new',
        roleCode: 'DEPARTMENT_ADMIN',
        scopeOrgUnitId: 'org-acct',
        validUntil: null,
      },
      undefined,
    )
  })

  it('已存在工号重导时按岗位补授缺失的管理员角色', async () => {
    const { handler, staffAccounts, roleAssignments } = createHarness({
      existingEmployees: [{ id: 'p-1', employeeNo: 'EMP0001', userId: 'user-1' }],
      activeOrgs: [{ id: 'org-acct', code: 'ACCT', type: 'DEPARTMENT' }],
    })
    const rows = [
      makeRow(2, {
        employeeNo: 'EMP0001',
        name: '宋宇轩',
        organizationCode: 'ACCT',
        kind: '工作人员',
        positionName: '院系管理员',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'admin', batchId: null })
    expect(verdicts[0]?.status).toBe('EXISTING')

    const result = await handler.confirm(rows, verdicts, {
      actorUserId: 'admin',
      batchId: null,
      jobId: 'job-1',
    })

    expect(result).toEqual({ insertedRows: 0, skippedRows: 1, updatedRows: 0 })
    expect(staffAccounts.create).not.toHaveBeenCalled()
    expect(roleAssignments.assign).toHaveBeenCalledWith(
      'admin',
      {
        userId: 'user-1',
        roleCode: 'DEPARTMENT_ADMIN',
        scopeOrgUnitId: 'org-acct',
        validUntil: null,
      },
      undefined,
    )
  })

  it('岗位要求的组织类型与组织编码不匹配时拦截', async () => {
    const { handler } = createHarness({
      activeOrgs: [{ id: 'org-major', code: 'ACCT-ACCT', type: 'MAJOR' }],
    })
    const rows = [
      makeRow(2, {
        employeeNo: 'EMP0007',
        name: '刘梓涵',
        email: 'liu@example.com',
        organizationCode: 'ACCT-ACCT',
        kind: '工作人员',
        positionName: '院系管理员',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'admin', batchId: null })

    expect(verdicts[0]?.status).toBe('INVALID')
    expect(verdicts[0]?.errorCode).toBe('POSITION_ROLE_SCOPE_MISMATCH')
  })

  it('覆盖模式下按表格更新档案，并以表为准撤销旧管理员角色、授予 TEACHER', async () => {
    const { handler, staffAccounts, roleAssignments, prisma } = createHarness({
      existingEmployees: [{ id: 'p-1', employeeNo: 'EMP0001', userId: 'user-1' }],
      existingUsers: [{ id: 'user-1', email: 'old@example.com' }],
      currentRoles: [
        { id: 'a-admin', role: { code: 'DEPARTMENT_ADMIN' }, scopeOrgUnitId: 'org-acct' },
      ],
      activeOrgs: [{ id: 'org-acct', code: 'ACCT', type: 'DEPARTMENT' }],
    })
    const rows = [
      makeRow(2, {
        employeeNo: 'EMP0001',
        name: '宋宇轩',
        email: 'new@example.com',
        organizationCode: 'ACCT',
        kind: '教师',
        positionName: '专任教师',
        teacherNo: 'T0001',
        title: '讲师',
        employmentStatus: '在职',
      }),
    ]
    const context = { actorUserId: 'admin', batchId: null, overwriteExisting: true }

    const verdicts = await handler.validatePreview(rows, context)

    expect(verdicts[0]?.status).toBe('EXISTING')

    const result = await handler.confirm(rows, verdicts, { ...context, jobId: 'job-1' })

    expect(result).toEqual({ insertedRows: 0, skippedRows: 0, updatedRows: 1 })
    expect(staffAccounts.create).not.toHaveBeenCalled()
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { realName: '宋宇轩', email: 'new@example.com' },
    })
    expect(prisma.personnelProfile.update).toHaveBeenCalledWith({
      where: { id: 'p-1' },
      data: {
        primaryOrganizationUnitId: 'org-acct',
        positionName: '专任教师',
        status: 'ACTIVE',
      },
    })
    expect(prisma.teacherProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ personnelProfileId: 'p-1', teacherNo: 'T0001' }),
      }),
    )
    expect(roleAssignments.revoke).toHaveBeenCalledWith('admin', 'a-admin', undefined)
    expect(roleAssignments.assign).toHaveBeenCalledWith(
      'admin',
      {
        userId: 'user-1',
        roleCode: 'TEACHER',
        scopeOrgUnitId: null,
        validUntil: null,
      },
      undefined,
    )
  })

  it('覆盖模式下邮箱被其他账号占用或任职状态非法时拦截', async () => {
    const { handler } = createHarness({
      existingEmployees: [{ id: 'p-1', employeeNo: 'EMP0001', userId: 'user-1' }],
      existingUsers: [{ id: 'user-2', email: 'taken@example.com' }],
      activeOrgs: [{ id: 'org-acct', code: 'ACCT', type: 'DEPARTMENT' }],
    })
    const context = { actorUserId: 'admin', batchId: null, overwriteExisting: true }
    const rows = [
      makeRow(2, {
        employeeNo: 'EMP0001',
        name: '宋宇轩',
        email: 'taken@example.com',
        organizationCode: 'ACCT',
        kind: '工作人员',
        positionName: '院系管理员',
      }),
      makeRow(3, {
        employeeNo: 'EMP0002',
        name: '郑若彤',
        email: 'zheng@example.com',
        organizationCode: 'ACCT',
        kind: '工作人员',
        positionName: '院系管理员',
        employmentStatus: '未知状态',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, context)

    expect(verdicts[0]?.errorCode).toBe('EMAIL_EXISTS')
    expect(verdicts[1]?.errorCode).toBe('EMPLOYMENT_STATUS_INVALID')
  })
})
