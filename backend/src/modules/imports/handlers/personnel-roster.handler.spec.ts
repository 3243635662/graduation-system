import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../../prisma/prisma.service.js'
import type { StaffAccountService } from '../../profiles/staff-account.service.js'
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
  existingEmployees?: Array<{ id: string; employeeNo: string }>
  existingTeachers?: Array<{ id: string; teacherNo: string }>
  activeOrgs?: Array<{ id: string; code: string; type: string }>
}) {
  const prisma = {
    personnelProfile: {
      findMany: vi.fn(async () => options?.existingEmployees ?? []),
    },
    teacherProfile: {
      findMany: vi.fn(async () => options?.existingTeachers ?? []),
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
  }

  const staffAccounts = {
    create: vi.fn(async () => ({})),
  }

  const handler = new PersonnelRosterHandler(
    prisma as unknown as PrismaService,
    staffAccounts as unknown as StaffAccountService,
  )

  return { handler, staffAccounts }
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
        organizationCode: 'CS',
        kind: '教师',
        positionName: '骨干教师',
        teacherNo: 'T1001',
        title: '教授',
      }),
      makeRow(3, {
        employeeNo: 'S2001',
        name: '李老师',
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

    expect(result).toEqual({ insertedRows: 2, skippedRows: 0 })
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
        organizationCode: 'CS',
        kind: '工作人员',
      }),
      makeRow(3, {
        employeeNo: 'E002',
        name: '赵六',
        organizationCode: 'CS',
        kind: '未知角色',
      }),
      makeRow(4, {
        employeeNo: 'E003',
        name: '陈七',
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
})
