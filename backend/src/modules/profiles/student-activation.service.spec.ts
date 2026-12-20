import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { EmailService } from '../auth/email/email.service.js'
import type { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import type { OrganizationService } from '../rbac/organizations/organization.service.js'
import { StudentActivationService } from './student-activation.service.js'
import { hashBindingCode } from './student-binding-code.js'

function createHarness(
  scope: 'ALL' | 'SUBTREE' | 'NONE' = 'ALL',
  orgUnitIds: string[] = ['class-1'],
) {
  const updates: Array<Record<string, unknown>> = []
  const sent: Array<Record<string, unknown>> = []
  const audits: Array<Record<string, unknown>> = []
  const profiles: Array<{
    id: string
    studentNo: string
    name: string
    email: string | null
    userId: string | null
    classId: string | null
  }> = [
    {
      id: 'p1',
      studentNo: '20240001',
      name: '张三',
      email: 'a@example.test',
      userId: null,
      classId: 'class-1',
    },
  ]

  const prisma = {
    studentProfile: {
      findMany: vi.fn(async () => profiles),
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }): Promise<Record<string, unknown> | null> =>
          profiles.find((item) => item.id === where.id) ?? null,
      ),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data)

        return data
      }),
    },
  }
  const scopeService = {
    resolve: vi.fn(async () =>
      scope === 'ALL'
        ? { kind: 'ALL' }
        : scope === 'NONE'
          ? { kind: 'NONE' }
          : { kind: 'SUBTREE', orgUnitIds },
    ),
    assertOrgUnitAccess: vi.fn(async () => undefined),
  }
  const organizationService = {
    hasSchoolNode: vi.fn(async (ids: string[]) => ids.includes('school-root')),
  }
  const email = {
    sendStudentActivationCode: vi.fn(async (options: Record<string, unknown>) => {
      sent.push(options)
    }),
  }
  const audit = { record: vi.fn(async (input: Record<string, unknown>) => audits.push(input)) }

  const service = new StudentActivationService(
    prisma as unknown as PrismaService,
    scopeService as unknown as OrganizationScopeService,
    organizationService as unknown as OrganizationService,
    email as unknown as EmailService,
    audit as unknown as AuditService,
  )

  return {
    service,
    prisma,
    email,
    audit,
    sent,
    updates,
    audits,
    scopeService,
    organizationService,
  }
}

describe('StudentActivationService', () => {
  it('批量发送：只存新码哈希，明文仅通过邮件发送', async () => {
    const h = createHarness()
    const result = await h.service.sendBatch('admin-1')

    expect(result).toMatchObject({ total: 1, sent: 1, failed: 0 })
    expect(h.sent[0]).toMatchObject({ to: 'a@example.test', studentNo: '20240001' })
    const code = String(h.sent[0]?.['code'])
    expect(h.updates[0]?.['bindingCodeHash']).toBe(hashBindingCode(code))
    expect(h.updates[0]?.['bindingCodeHash']).not.toBe(code)
    expect(h.audits[0]).toMatchObject({ action: 'student.activation.batch_send' })
    // 全部未激活：不限制此前是否发送过激活码，也不要求已有绑定码
    expect(h.prisma.studentProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: null, email: { not: null } },
      }),
    )
  })

  it('学校管理员批量发送包含未分班学生', async () => {
    const h = createHarness('SUBTREE', ['school-root', 'class-1'])

    await h.service.sendBatch('school-admin')

    expect(h.organizationService.hasSchoolNode).toHaveBeenCalled()
    expect(h.prisma.studentProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: null, email: { not: null } },
      }),
    )
  })

  it('院系范围批量发送仅限授权班级', async () => {
    const h = createHarness('SUBTREE', ['class-1'])

    await h.service.sendBatch('dept-admin')

    expect(h.prisma.studentProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: null, email: { not: null }, classId: { in: ['class-1'] } },
      }),
    )
  })

  it('按勾选的学生发送，并覆盖旧激活码哈希', async () => {
    const h = createHarness()

    const result = await h.service.sendBatch('admin-1', { profileIds: ['p1'] })

    expect(result).toMatchObject({ total: 1, sent: 1, failed: 0 })
    expect(h.email.sendStudentActivationCode).toHaveBeenCalledOnce()
    expect(h.updates[0]?.['bindingCodeHash']).toBeTruthy()
    expect(h.updates[0]?.['activationSentAt']).toBeInstanceOf(Date)
  })

  it('单独发送写入单人审计并记录目标', async () => {
    const h = createHarness()

    const result = await h.service.sendSingle('admin-1', 'p1')

    expect(result).toMatchObject({ total: 1, sent: 1, failed: 0 })
    expect(h.audits[0]).toMatchObject({
      action: 'student.activation.single_send',
      targetId: 'p1',
    })
  })

  it('勾选已激活账号时计入失败并说明原因', async () => {
    const h = createHarness()
    h.prisma.studentProfile.findMany.mockResolvedValueOnce([
      {
        id: 'p1',
        studentNo: '20240001',
        name: '张三',
        email: 'a@example.test',
        userId: 'user-1',
        classId: 'class-1',
      },
    ])

    const result = await h.service.sendBatch('admin-1', { profileIds: ['p1'] })

    expect(result).toMatchObject({ total: 1, sent: 0, failed: 1 })
    expect(result.errors[0]).toMatchObject({ studentNo: '20240001', reason: '该学生已激活账号' })
    expect(h.email.sendStudentActivationCode).not.toHaveBeenCalled()
  })

  it('越权勾选授权范围外的学生时拒绝发送', async () => {
    const h = createHarness('SUBTREE', ['class-1'])
    h.prisma.studentProfile.findMany.mockResolvedValueOnce([
      {
        id: 'p2',
        studentNo: '20240002',
        name: '李四',
        email: 'b@example.test',
        userId: null,
        classId: 'class-2',
      },
    ])

    await expect(h.service.sendBatch('dept-admin', { profileIds: ['p2'] })).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    expect(h.email.sendStudentActivationCode).not.toHaveBeenCalled()
  })

  it('邮件发送失败时不更新哈希，计入失败数', async () => {
    const h = createHarness()
    h.email.sendStudentActivationCode.mockRejectedValueOnce(new Error('SMTP down'))

    const result = await h.service.sendBatch('admin-1')

    expect(result).toMatchObject({ sent: 0, failed: 1 })
    expect(h.updates).toHaveLength(0)
  })

  it('无组织范围时拒绝发送', async () => {
    const h = createHarness('NONE')

    await expect(h.service.sendBatch('admin-1')).rejects.toBeInstanceOf(ForbiddenException)
    expect(h.email.sendStudentActivationCode).not.toHaveBeenCalled()
  })

  it('修正邮箱仅允许未激活档案，且写审计', async () => {
    const h = createHarness()
    const result = await h.service.correctEmail('p1', '  NEW@Example.test ', 'admin-1')

    expect(result.email).toBe('new@example.test')
    expect(h.audits[0]).toMatchObject({ action: 'student.activation.email_corrected' })
  })

  it('已激活档案不能由管理员修改邮箱', async () => {
    const h = createHarness()
    h.prisma.studentProfile.findUnique.mockResolvedValueOnce({
      id: 'p1',
      studentNo: '20240001',
      userId: 'user-1',
      classId: 'class-1',
    })

    await expect(
      h.service.correctEmail('p1', 'new@example.test', 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException)
  })
})
