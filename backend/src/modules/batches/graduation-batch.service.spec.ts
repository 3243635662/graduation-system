import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { beforeEach, describe, expect, it } from 'vitest'

import type { GraduationBatchStatus } from '../../../generated/prisma/client.js'
import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { OrganizationScope } from '../rbac/authorization/organization-scope.service.js'
import { GraduationBatchService } from './graduation-batch.service.js'

interface BatchRow {
  id: string
  code: string
  name: string
  academicYear: number
  status: GraduationBatchStatus
  deletedAt: Date | null
  startAt: Date | null
  endAt: Date | null
  createdAt: Date
  createdById: string | null
}

interface ParticipantRow {
  batchId: string
  studentProfileId: string
  classId: string
  status: 'ACTIVE' | 'WITHDRAWN'
}

interface BatchWhere {
  id?: string
  deletedAt?: Date | null
  status?: GraduationBatchStatus
  students?: {
    some?: { studentProfile?: { classId?: { in?: string[] } } }
  }
}

interface BatchStudentWhere {
  batchId?: string
  status?: string
  studentProfile?: { classId?: { in?: string[] } }
}

function createHarness() {
  const createdAt = new Date('2026-01-01T00:00:00.000Z')
  const batches: BatchRow[] = [
    {
      id: 'batch-1',
      code: 'B2026-1',
      name: '2026 届第一批',
      academicYear: 2026,
      status: 'ACTIVE',
      deletedAt: null,
      startAt: null,
      endAt: null,
      createdAt,
      createdById: 'admin-1',
    },
    {
      id: 'batch-2',
      code: 'B2026-2',
      name: '2026 届第二批',
      academicYear: 2026,
      status: 'DRAFT',
      deletedAt: null,
      startAt: null,
      endAt: null,
      createdAt,
      createdById: 'admin-1',
    },
  ]
  const students: ParticipantRow[] = [
    { batchId: 'batch-1', studentProfileId: 'student-a', classId: 'class-a', status: 'ACTIVE' },
    { batchId: 'batch-1', studentProfileId: 'student-b', classId: 'class-b', status: 'ACTIVE' },
    { batchId: 'batch-2', studentProfileId: 'student-b', classId: 'class-b', status: 'ACTIVE' },
  ]

  const countStudents = (where: BatchStudentWhere): number =>
    students.filter((row) => {
      if (where.batchId !== undefined && row.batchId !== where.batchId) return false
      if (where.status !== undefined && row.status !== where.status) return false
      const classIds = where.studentProfile?.classId?.in

      return classIds === undefined || classIds.includes(row.classId)
    }).length

  const matchesBatch = (batch: BatchRow, where: BatchWhere): boolean => {
    if (where.deletedAt === null && batch.deletedAt !== null) return false
    if (where.id !== undefined && batch.id !== where.id) return false
    if (where.status !== undefined && batch.status !== where.status) return false

    const classIds = where.students?.some?.studentProfile?.classId?.in
    if (
      classIds !== undefined &&
      !students.some((row) => row.batchId === batch.id && classIds.includes(row.classId))
    ) {
      return false
    }

    return true
  }

  const prisma = {
    graduationBatch: {
      async findMany({ where }: { where: BatchWhere }) {
        return batches
          .filter((batch) => matchesBatch(batch, where))
          .map((batch) => ({
            ...batch,
            _count: {
              students: countStudents({
                batchId: batch.id,
                ...(where.students?.some?.studentProfile
                  ? { studentProfile: where.students.some.studentProfile }
                  : {}),
              }),
            },
          }))
      },
      async count({ where }: { where: BatchWhere }) {
        return batches.filter((batch) => matchesBatch(batch, where)).length
      },
      async findFirst({ where }: { where: BatchWhere }) {
        return batches.find((batch) => matchesBatch(batch, where)) ?? null
      },
    },
    batchStudent: {
      async count({ where }: { where: BatchStudentWhere }) {
        return countStudents(where)
      },
    },
  }
  const audit = { record: async () => ({ id: 'audit-1' }) }

  return {
    service: new GraduationBatchService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    ),
  }
}

const classAScope: OrganizationScope = { kind: 'SUBTREE', orgUnitIds: ['class-a'] }
const allScope: OrganizationScope = { kind: 'ALL' }
const noneScope: OrganizationScope = { kind: 'NONE' }
const pageQuery = { page: 1, pageSize: 10 }

describe('GraduationBatchService 数据范围', () => {
  let service: GraduationBatchService

  beforeEach(() => {
    service = createHarness().service
  })

  it('全校范围可以看到全部批次', async () => {
    const result = await service.list(pageQuery, allScope)

    expect(result.total).toBe(2)
    expect(result.list).toHaveLength(2)
  })

  it('院系范围只返回含范围内学生的批次，学生数也按范围裁剪', async () => {
    const result = await service.list(pageQuery, classAScope)

    expect(result.total).toBe(1)
    expect(result.list.map((row) => row.id)).toEqual(['batch-1'])
    expect(result.list[0]?.studentCount).toBe(1)
  })

  it('非全校范围不能读他人批次详情', async () => {
    await expect(service.findScopedDetail('batch-2', classAScope)).rejects.toBeInstanceOf(
      NotFoundException,
    )

    const detail = await service.findScopedDetail('batch-1', classAScope)

    expect(detail.id).toBe('batch-1')
    expect(detail.studentCount).toBe(1)
    expect(detail.activeStudentCount).toBe(1)
  })

  it('NONE 范围直接拒绝，不退化成全量查询', async () => {
    await expect(service.list(pageQuery, noneScope)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(service.findScopedDetail('batch-1', noneScope)).rejects.toBeInstanceOf(
      ForbiddenException,
    )
  })
})
