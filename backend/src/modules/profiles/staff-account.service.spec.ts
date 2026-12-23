import { BadRequestException, ConflictException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { MenuCacheInvalidatorService } from '../menus/menu-cache-invalidator.service.js'
import type { OrganizationService } from '../rbac/organizations/organization.service.js'
import { StaffAccountService } from './staff-account.service.js'

const ORG = { id: 'org-dept', type: 'DEPARTMENT', status: 'ACTIVE' }

function createHarness(existingEmployeeNo: string | null = null) {
  const users: Array<Record<string, unknown>> = []
  const userRoles: Array<Record<string, unknown>> = []
  const personnel: Array<Record<string, unknown>> = []
  const teachers: Array<Record<string, unknown>> = []
  const invalidated: string[] = []
  const audits: Array<Record<string, unknown>> = []

  const prisma = {
    $transaction: async (callback: (tx: unknown) => unknown) => callback(prisma),
    personnelProfile: {
      async findUnique({ where }: { where: { employeeNo: string } }) {
        return existingEmployeeNo === where.employeeNo ? { id: 'existing' } : null
      },
      async create({ data }: { data: Record<string, unknown> }) {
        const row = { id: `personnel-${personnel.length + 1}`, ...data }
        personnel.push(row)

        return row
      },
    },
    teacherProfile: {
      async findUnique() {
        return null
      },
      async create({ data }: { data: Record<string, unknown> }) {
        const row = { id: `teacher-${teachers.length + 1}`, ...data }
        teachers.push(row)

        return row
      },
    },
    role: {
      async findUnique({ where }: { where: { code: string } }) {
        return where.code === 'TEACHER' ? { id: 'role-teacher', status: 'ACTIVE' } : null
      },
    },
    user: {
      async create({ data }: { data: Record<string, unknown> }) {
        const row = { id: `user-${users.length + 1}`, ...data }
        users.push(row)

        return { id: row.id, realName: data['realName'] as string }
      },
    },
    userRole: {
      async create({ data }: { data: Record<string, unknown> }) {
        userRoles.push(data)

        return data
      },
    },
  }

  const organizationService = {
    async findById() {
      return ORG
    },
  }
  const invalidator = {
    commitThenInvalidate: vi.fn(async (reason: string, run: () => Promise<unknown>) => {
      const result = await run()
      invalidated.push(reason)

      return result
    }),
  }
  const audit = { record: vi.fn(async (input: Record<string, unknown>) => audits.push(input)) }

  const service = new StaffAccountService(
    prisma as unknown as PrismaService,
    organizationService as unknown as OrganizationService,
    invalidator as unknown as MenuCacheInvalidatorService,
    audit as unknown as AuditService,
  )

  return { service, users, userRoles, personnel, teachers, invalidated, audits }
}

const teacherInput = {
  employeeNo: 'T001',
  name: '王老师',
  email: 'teacher@example.com',
  primaryOrganizationUnitId: ORG.id,
  kind: 'TEACHER' as const,
  positionName: '教授',
  title: '教授',
}

describe('StaffAccountService', () => {
  it('教师账号：工号登录、授予 TEACHER、建立教师档案并提升菜单版本', async () => {
    const harness = createHarness()
    const result = await harness.service.create(teacherInput, 'admin-1')

    expect(harness.users[0]).toMatchObject({
      email: 'teacher@example.com',
      realName: '王老师',
    })
    expect(result.user.id).toBe('user-1')
    expect(harness.userRoles).toEqual([
      expect.objectContaining({ roleId: 'role-teacher', scopeKey: 'GLOBAL' }),
    ])
    expect(harness.personnel[0]).toMatchObject({ employeeNo: 'T001', userId: 'user-1' })
    expect(harness.teachers[0]).toMatchObject({ teacherNo: 'T001', title: '教授' })
    expect(harness.invalidated).toEqual(['staff-account.create'])
  })

  it('辅导员与工作人员：不建教师档案、不授予任何角色，岗位名不推断管理员', async () => {
    for (const kind of ['COUNSELOR', 'STAFF'] as const) {
      const harness = createHarness()
      await harness.service.create(
        { ...teacherInput, employeeNo: kind, kind, positionName: 'SCHOOL_ADMIN' },
        'admin-1',
      )

      expect(harness.teachers).toHaveLength(0)
      expect(harness.userRoles).toHaveLength(0)
      expect(harness.personnel[0]).toMatchObject({ positionName: 'SCHOOL_ADMIN' })
    }
  })

  it('工号重复时拒绝创建', async () => {
    const harness = createHarness('T001')

    await expect(harness.service.create(teacherInput, 'admin-1')).rejects.toBeInstanceOf(
      ConflictException,
    )
  })

  it('正式组织归属为班级时拒绝创建', async () => {
    const harness = createHarness()
    const organizationService = {
      findById: async () => ({ id: 'org-class', type: 'CLASS', status: 'ACTIVE' }),
    }
    const service = new StaffAccountService(
      harness.users as never,
      organizationService as unknown as OrganizationService,
      {} as MenuCacheInvalidatorService,
      {} as AuditService,
    )

    await expect(service.create(teacherInput, 'admin-1')).rejects.toBeInstanceOf(
      BadRequestException,
    )
  })
})
