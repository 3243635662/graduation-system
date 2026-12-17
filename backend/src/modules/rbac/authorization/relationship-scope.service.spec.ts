import { ForbiddenException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../../prisma/prisma.service.js'
import type { OrganizationService } from '../organizations/organization.service.js'
import type { PermissionService } from './permission.service.js'
import { RelationshipScopeService } from './relationship-scope.service.js'

const NOW = new Date('2026-06-01T00:00:00.000Z')

function harness(assignments: Array<{ dataScope: string; scopeOrgUnitId?: string | null }>) {
  const permissionService = {
    findPermissionAssignments: vi.fn(async () => assignments),
  }
  const organizationService = {
    getSubtreeIds: vi.fn(async (id: string) => [`${id}-1`, `${id}-2`]),
  }
  const prisma = {
    supervisionAssignment: {
      findMany: vi.fn(async () => [
        { studentProfile: { userId: 'student-1' } },
        { studentProfile: { userId: null } },
      ]),
    },
    studentProfile: {
      findMany: vi.fn(async () => [{ userId: 'student-2' }, { userId: null }]),
    },
    personnelProfile: {
      findMany: vi.fn(async () => [{ userId: 'staff-1' }]),
    },
  }

  const service = new RelationshipScopeService(
    permissionService as unknown as PermissionService,
    organizationService as unknown as OrganizationService,
    prisma as unknown as PrismaService,
  )

  return { service, prisma, permissionService }
}

describe('RelationshipScopeService', () => {
  it('没有有效分配时返回 NONE，失败关闭', async () => {
    const { service } = harness([])

    await expect(service.resolve('user-1', 'graduation:material:read', NOW)).resolves.toEqual({
      kind: 'NONE',
    })
    expect(() => service.assertSubjectAccess({ kind: 'NONE' }, 'student-1')).toThrow(
      ForbiddenException,
    )
  })

  it('GLOBAL 范围返回全部主体', async () => {
    const { service } = harness([{ dataScope: 'GLOBAL' }])

    await expect(service.resolve('user-1', 'graduation:material:read', NOW)).resolves.toEqual({
      kind: 'ALL',
    })
    expect(service.toUserFilter({ kind: 'ALL' })).toBeUndefined()
  })

  it('SELF 范围只包含本人', async () => {
    const { service } = harness([{ dataScope: 'SELF' }])

    await expect(service.resolve('user-1', 'graduation:progress:read', NOW)).resolves.toEqual({
      kind: 'SUBJECTS',
      userIds: ['user-1'],
    })
  })

  it('ASSIGNED 范围解析当前有效指导关系中的学生', async () => {
    const { service, prisma } = harness([{ dataScope: 'ASSIGNED' }])

    const scope = await service.resolve('teacher-1', 'graduation:material:read', NOW)

    expect(scope).toEqual({ kind: 'SUBJECTS', userIds: ['student-1'] })
    expect(prisma.supervisionAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          teacherProfile: { personnelProfile: { userId: 'teacher-1' } },
        }),
      }),
    )
  })

  it('组织范围解析子树内的学生与教职工', async () => {
    const { service } = harness([{ dataScope: 'DEPARTMENT', scopeOrgUnitId: 'org-cs' }])

    const scope = await service.resolve('admin-1', 'graduation:progress:read', NOW)

    expect(scope).toEqual({
      kind: 'SUBJECTS',
      userIds: ['student-2', 'staff-1'],
    })
  })

  it('单主体校验拒绝范围外学生', async () => {
    const { service } = harness([{ dataScope: 'SELF' }])
    const scope = await service.resolve('user-1', 'graduation:progress:read', NOW)

    expect(() => service.assertSubjectAccess(scope, 'user-1')).not.toThrow()
    expect(() => service.assertSubjectAccess(scope, 'other')).toThrow(
      '没有访问该学生毕业设计数据的权限',
    )
  })
})
