import { BadRequestException, ConflictException } from '@nestjs/common'
import { beforeEach, describe, expect, it } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import { SelectionService } from './selection.service.js'

function createHarness(options: { locked?: boolean } = {}) {
  const audits: Array<Record<string, unknown>> = []
  const rounds: Array<Record<string, unknown>> = []
  const participations: Array<Record<string, unknown>> = []

  const prisma = {
    $transaction: async (cb: (tx: unknown) => unknown) => cb(prisma),
    $queryRaw: async () => [{ id: 'round-1' }],
    graduationBatch: {
      findFirst: async () => ({ id: 'batch-1', status: 'ACTIVE' }),
    },
    selectionRound: {
      findFirst: async () => ({
        id: 'round-1',
        batchId: 'batch-1',
        roundNo: 1,
        preferenceStartAt: new Date('2030-01-01T00:00:00.000Z'),
        preferenceEndAt: new Date('2030-01-10T00:00:00.000Z'),
        teacherStartAt: new Date('2030-01-11T00:00:00.000Z'),
        teacherEndAt: new Date('2030-01-20T00:00:00.000Z'),
        selfSelectTeacherEndAt: null,
        coordinationStartAt: null,
        publishDeadlineAt: null,
        participationConfiguredAt: null,
        participationLockedAt: options.locked ? new Date('2030-01-01T00:00:00.000Z') : null,
        createdAt: new Date(),
        batch: { code: 'B1', name: '批次一' },
      }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: 'round-1', ...data }
        rounds.push(row)
        return row
      },
      updateMany: async () => ({ count: 1 }),
      update: async () => ({ count: 1 }),
      count: async () => rounds.length,
      findMany: async () => rounds,
    },
    selectionParticipation: {
      findMany: async () => participations,
      groupBy: async () => [],
      upsert: async ({ create }: { create: Record<string, unknown> }) => {
        participations.push(create)
        return create
      },
      deleteMany: async () => ({ count: 0 }),
      count: async () => participations.length,
    },
    batchStudent: {
      findMany: async () => [{ id: 'bs-1' }, { id: 'bs-2' }],
    },
  }

  const audit = {
    record: async (input: Record<string, unknown>) => {
      audits.push(input)
      return { id: 'audit-1' }
    },
  }

  return {
    service: new SelectionService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    ),
    audits,
    rounds,
    participations,
  }
}

const times = {
  preferenceStartAt: '2030-01-01T00:00:00.000Z',
  preferenceEndAt: '2030-01-10T00:00:00.000Z',
  teacherStartAt: '2030-01-11T00:00:00.000Z',
  teacherEndAt: '2030-01-20T00:00:00.000Z',
}

const allScope = { kind: 'ALL' } as const

describe('SelectionService（P1 参与范围与轮次）', () => {
  let harness: ReturnType<typeof createHarness>

  beforeEach(() => {
    harness = createHarness()
  })

  it('志愿截止时间晚于教师开始时间时拒绝创建', async () => {
    await expect(
      harness.service.create(
        { batchId: 'batch-1', ...times, teacherStartAt: '2030-01-05T00:00:00.000Z' },
        'actor-1',
        allScope,
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('参与范围锁定时拒绝修改并给出冲突', async () => {
    const locked = createHarness({ locked: true })

    await expect(
      locked.service.update('round-1', { ...times }, 'actor-1', allScope),
    ).rejects.toBeInstanceOf(ConflictException)
    expect(locked.rounds).toHaveLength(0)
  })

  it('无组织范围时拒绝查询', async () => {
    await expect(harness.service.list({}, { kind: 'NONE' })).rejects.toThrow(
      '没有可用的选择轮次组织范围',
    )
  })
})
