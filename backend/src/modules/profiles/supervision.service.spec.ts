import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common'
import { beforeEach, describe, expect, it } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { OrganizationScope } from '../rbac/authorization/organization-scope.service.js'
import { SupervisionService } from './supervision.service.js'

interface Assignment {
  id: string
  studentProfileId: string
  teacherProfileId: string
  batchId: string
  isPrimary: boolean
  source: string
  validFrom: Date
  validUntil: Date | null
  assignedById: string | null
}

interface HarnessOptions {
  studentClassId?: string
  teacherOrgUnitId?: string
}

function createHarness(options: HarnessOptions = {}) {
  const studentClassId = options.studentClassId ?? 'class-a'
  const teacherOrgUnitId = options.teacherOrgUnitId ?? 'dept-a'
  const assignments: Assignment[] = []
  const history: Array<Record<string, unknown>> = []
  const audits: Array<Record<string, unknown>> = []
  const assignmentWheres: Array<Record<string, unknown>> = []
  const lockOrder: string[] = []
  const eventOrder: string[] = []
  let transactionCount = 0

  const prisma = {
    $transaction: async (callback: (tx: unknown) => unknown) => {
      transactionCount += 1
      return callback(prisma)
    },
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join('')

      if (sql.includes('COUNT(*)')) {
        eventOrder.push('count')
        return [{ count: assignments.length }]
      }

      const teacherId = String(values[0])
      lockOrder.push(teacherId)
      eventOrder.push(`lock:${teacherId}`)
      return [{ id: teacherId }]
    },
    graduationBatch: {
      async findFirst() {
        return { id: 'batch-1', status: 'ACTIVE' }
      },
    },
    batchStudent: {
      async findFirst({ where }: { where: { studentProfile?: { classId?: { in?: string[] } } } }) {
        const classIds = where.studentProfile?.classId?.in

        if (classIds !== undefined && !classIds.includes(studentClassId)) return null

        return { id: 'participation-1', studentProfile: { classId: studentClassId } }
      },
    },
    studentProfile: {
      async findUnique() {
        return { id: 'student-1', classId: studentClassId }
      },
    },
    teacherProfile: {
      async findUnique() {
        return {
          id: 'teacher-1',
          status: 'ACTIVE',
          personnelProfile: { status: 'ACTIVE', primaryOrganizationUnitId: teacherOrgUnitId },
        }
      },
    },
    supervisionAssignment: {
      async findFirst({ where }: { where: Record<string, unknown> }) {
        return (
          assignments.find((row) =>
            Object.entries(where).every(([key, value]) => row[key as keyof Assignment] === value),
          ) ?? null
        )
      },
      async findUnique({ where }: { where: { id: string } }) {
        return assignments.find((row) => row.id === where.id) ?? null
      },
      async findMany({ where }: { where: Record<string, unknown> }) {
        assignmentWheres.push(where)

        return assignments
      },
      async count({ where }: { where?: Record<string, unknown> }) {
        if (where) assignmentWheres.push(where)

        return assignments.length
      },
      async create({ data }: { data: Record<string, unknown> }) {
        const row: Assignment = {
          id: `assignment-${assignments.length + 1}`,
          studentProfileId: String(data['studentProfileId']),
          teacherProfileId: String(data['teacherProfileId']),
          batchId: String(data['batchId']),
          isPrimary: Boolean(data['isPrimary']),
          source: String(data['source']),
          validFrom: new Date(),
          validUntil: null,
          assignedById: null,
        }
        assignments.push(row)

        return {
          ...row,
          studentProfile: { studentNo: '20240001', name: '张三' },
          teacherProfile: { teacherNo: 'T001' },
        }
      },
      async delete({ where }: { where: { id: string } }) {
        const index = assignments.findIndex((row) => row.id === where.id)

        if (index < 0) throw new Error('not found')
        assignments.splice(index, 1)

        return { id: where.id }
      },
    },
    supervisionAssignmentHistory: {
      async create({ data }: { data: Record<string, unknown> }) {
        history.push(data)

        return data
      },
    },
  }

  const audit = {
    record: async (input: Record<string, unknown>) => {
      audits.push(input)

      return { id: 'audit-1' }
    },
  }

  return {
    service: new SupervisionService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    ),
    prisma,
    assignments,
    history,
    audits,
    assignmentWheres,
    lockOrder,
    eventOrder,
    get transactionCount() {
      return transactionCount
    },
  }
}

const baseInput = {
  studentProfileId: 'student-1',
  teacherProfileId: 'teacher-1',
  batchId: 'batch-1',
  isPrimary: true,
  source: 'MANUAL' as const,
}

const deptAScope: OrganizationScope = {
  kind: 'SUBTREE',
  orgUnitIds: ['dept-a', 'class-a'],
}

describe('SupervisionService', () => {
  let harness: ReturnType<typeof createHarness>

  beforeEach(() => {
    harness = createHarness()
  })

  it('建立主指导教师关系并写审计', async () => {
    const created = await harness.service.assign(baseInput, 'admin-1')

    expect(created.id).toBe('assignment-1')
    expect(harness.history).toHaveLength(0)
    expect(harness.audits[0]).toMatchObject({
      action: 'supervision.assignment.create',
      targetId: 'assignment-1',
      scopeOrgUnitId: 'class-a',
      after: expect.objectContaining({ batchId: 'batch-1' }),
    })
  })

  it('同一学生同一批次已有主指导教师时拒绝，不会静默覆盖', async () => {
    await harness.service.assign(baseInput, 'admin-1')

    await expect(harness.service.assign(baseInput, 'admin-1')).rejects.toBeInstanceOf(
      ConflictException,
    )
    expect(harness.assignments).toHaveLength(1)
  })

  it('教师指导人数达到上限时拒绝', async () => {
    const original = process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER']
    process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'] = '1'

    try {
      await harness.service.assign(baseInput, 'admin-1')

      await expect(
        harness.service.assign(
          { ...baseInput, studentProfileId: 'student-2', isPrimary: false },
          'admin-1',
        ),
      ).rejects.toBeInstanceOf(BadRequestException)
    } finally {
      if (original === undefined) delete process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER']
      else process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'] = original
    }
  })

  it('撤销时先写不可变历史再删当前关系', async () => {
    const created = await harness.service.assign(baseInput, 'admin-1')

    await expect(harness.service.revoke(created.id, '学生主动申请', 'admin-1')).resolves.toBe(
      created.id,
    )

    expect(harness.history).toHaveLength(1)
    expect(harness.history[0]).toMatchObject({
      assignmentId: created.id,
      revocationReason: 'MANUAL',
      reason: '学生主动申请',
    })
    expect(harness.audits.at(-1)).toMatchObject({
      action: 'supervision.assignment.revoke',
      scopeOrgUnitId: 'class-a',
      after: { batchId: 'batch-1' },
    })
    expect(harness.assignments).toHaveLength(0)
  })

  it('改派时撤销旧关系并建立新关系，历史保留改派原因', async () => {
    const created = await harness.service.assign(baseInput, 'admin-1')

    await harness.service.reassign(
      created.id,
      { teacherProfileId: 'teacher-2', source: 'MANUAL', reason: '教师申请调整' },
      'admin-1',
    )

    expect(harness.history[0]).toMatchObject({ revocationReason: 'REASSIGNED' })
    expect(harness.assignments).toHaveLength(1)
    expect(harness.assignments[0]?.teacherProfileId).toBe('teacher-2')
    expect(harness.audits.at(-1)).toMatchObject({
      action: 'supervision.assignment.reassign',
      scopeOrgUnitId: 'class-a',
      after: expect.objectContaining({ batchId: 'batch-1' }),
    })
  })

  it('撤销不存在的关系返回 404', async () => {
    await expect(harness.service.revoke('missing', '原因', 'admin-1')).rejects.toBeInstanceOf(
      NotFoundException,
    )
  })

  it('院系管理员不能跨院系给别的学生分配指导关系', async () => {
    const crossDept = createHarness({ studentClassId: 'class-b' })

    await expect(
      crossDept.service.assign(baseInput, 'dept-admin', undefined, deptAScope),
    ).rejects.toBeInstanceOf(ForbiddenException)
    expect(crossDept.assignments).toHaveLength(0)
  })

  it('跨范围撤销指导关系被拒绝，原关系不会被删除', async () => {
    const crossDept = createHarness({ studentClassId: 'class-b' })
    const created = await crossDept.service.assign(baseInput, 'admin-1')

    await expect(
      crossDept.service.revoke(created.id, '原因', 'dept-admin', deptAScope),
    ).rejects.toBeInstanceOf(ForbiddenException)
    expect(crossDept.assignments).toHaveLength(1)
  })

  it('列表查询把组织范围下推到 Prisma where', async () => {
    await harness.service.list({ page: 1, pageSize: 10 }, deptAScope)

    expect(harness.assignmentWheres[0]).toMatchObject({
      studentProfile: { classId: { in: ['dept-a', 'class-a'] } },
    })
  })

  it('建立指导关系时在人数统计前锁定教师行，且校验与写入共用同一事务', async () => {
    await harness.service.assign(baseInput, 'admin-1')

    expect(harness.lockOrder).toEqual(['teacher-1'])
    expect(harness.eventOrder.indexOf('lock:teacher-1')).toBeLessThan(
      harness.eventOrder.indexOf('count'),
    )
    expect(harness.transactionCount).toBe(1)
  })

  it('传入外部事务时不另开事务，教师行锁落在同一事务客户端', async () => {
    await harness.service.assign(baseInput, 'admin-1', harness.prisma as never)

    expect(harness.transactionCount).toBe(0)
    expect(harness.lockOrder).toEqual(['teacher-1'])
  })

  it('撤销时锁定教师行后再删当前关系', async () => {
    const created = await harness.service.assign(baseInput, 'admin-1')
    harness.lockOrder.length = 0

    await harness.service.revoke(created.id, '学生主动申请', 'admin-1')

    expect(harness.lockOrder).toEqual(['teacher-1'])
  })

  it('改派时按教师 ID 升序锁定新旧教师且不重复加锁', async () => {
    const created = await harness.service.assign(baseInput, 'admin-1')
    harness.lockOrder.length = 0

    await harness.service.reassign(
      created.id,
      { teacherProfileId: 'teacher-2', source: 'MANUAL', reason: '教师申请调整' },
      'admin-1',
    )

    expect(harness.lockOrder).toEqual(['teacher-1', 'teacher-2'])
  })
})
