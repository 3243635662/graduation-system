import { PermissionCode } from '@graduation/shared'
import { describe, expect, it } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type {
  OrganizationScope,
  OrganizationScopeService,
} from '../rbac/authorization/organization-scope.service.js'
import type { DashboardSummaryQuery } from './dashboard.schema.js'
import { DashboardService } from './dashboard.service.js'

type Args = Record<string, unknown>

interface Call {
  model: string
  method: string
  args: Args
}

const USER_ID = 'user-1'
const ORG_IDS = ['school', 'dept', 'class']
const QUERY: DashboardSummaryQuery = { days: 14 }

const TREND_ROWS = [{ createdAt: new Date() }]
const FILE_ROWS = [
  { provider: 'LOCAL', sizeBytes: 10n },
  { provider: 'LOCAL', sizeBytes: 5n },
  { provider: 'QINIU_S3', sizeBytes: 7n },
]
const AUDIT_ROWS = [
  {
    id: 'audit-1',
    action: 'student.profile.transfer',
    targetType: 'STUDENT_PROFILE',
    result: 'SUCCESS',
    actorType: 'USER',
    actorLabel: null,
    createdAt: new Date('2026-11-15T10:00:00.000Z'),
    actor: { realName: '管理员' },
  },
]
const IMPORT_JOB_ROWS = [
  {
    id: 'job-1',
    type: 'STUDENT_ROSTER',
    status: 'SUCCEEDED',
    fileName: 'students.xlsx',
    totalRows: 10,
    insertedRows: 8,
    invalidRows: 1,
    createdAt: new Date('2026-11-15T11:00:00.000Z'),
  },
]

function scopesFor(kind: OrganizationScope['kind']): Record<string, OrganizationScope> {
  const scope: OrganizationScope =
    kind === 'SUBTREE' ? { kind: 'SUBTREE', orgUnitIds: ORG_IDS } : { kind }

  return Object.fromEntries(Object.values(PermissionCode).map((code) => [code, scope]))
}

function createHarness(scopes: Record<string, OrganizationScope>) {
  const calls: Call[] = []

  const record = (model: string, method: string, args: Args) => {
    calls.push({ model, method, args })
  }

  const prisma = {
    user: {
      count: async (args: Args) => {
        record('user', 'count', args)

        return 4
      },
    },
    studentProfile: {
      count: async (args: Args) => {
        record('studentProfile', 'count', args)

        return 2
      },
    },
    personnelProfile: {
      count: async (args: Args) => {
        record('personnelProfile', 'count', args)

        return 3
      },
    },
    graduationBatch: {
      count: async (args: Args) => {
        record('graduationBatch', 'count', args)

        return 1
      },
    },
    importRow: {
      count: async (args: Args) => {
        record('importRow', 'count', args)

        return 1
      },
    },
    importJob: {
      findMany: async (args: Args) => {
        record('importJob', 'findMany', args)
        const select = (args['select'] ?? {}) as Args

        return select['fileName'] ? IMPORT_JOB_ROWS : TREND_ROWS
      },
    },
    fileObject: {
      findMany: async (args: Args) => {
        record('fileObject', 'findMany', args)

        return FILE_ROWS
      },
    },
    auditLog: {
      findMany: async (args: Args) => {
        record('auditLog', 'findMany', args)

        return AUDIT_ROWS
      },
    },
  } as unknown as PrismaService

  const scopeService = {
    resolve: async (_userId: string, permission: string) =>
      scopes[permission] ?? ({ kind: 'NONE' } as OrganizationScope),
  } as unknown as OrganizationScopeService

  return { service: new DashboardService(prisma, scopeService), calls }
}

function whereOf(
  calls: Call[],
  model: string,
  method: string,
  match: (args: Args) => boolean = () => true,
): Args {
  const call = calls.find(
    (item) => item.model === model && item.method === method && match(item.args),
  )

  if (!call) throw new Error(`missing ${model}.${method} call`)

  return (call.args['where'] ?? {}) as Args
}

const isTotalUserCount = (args: Args) => !('status' in (args['where'] as Args))
const isTrendQuery = (args: Args) => {
  const select = (args['select'] ?? {}) as Args

  return !('fileName' in select)
}
const isRecentJobQuery = (args: Args) => !isTrendQuery(args)

describe('DashboardService', () => {
  it('按组织子树汇总全部数据，并补齐固定状态与 14 天趋势', async () => {
    const harness = createHarness(scopesFor('SUBTREE'))

    const summary = await harness.service.summary(USER_ID, QUERY)

    expect(summary.users).toEqual({ total: 4, active: 4 })
    expect(summary.students).toBe(2)
    expect(summary.personnel).toBe(3)
    expect(summary.batches.map((item) => item.status)).toEqual([
      'DRAFT',
      'UPCOMING',
      'ACTIVE',
      'COMPLETED',
      'ARCHIVED',
    ])
    expect(summary.importRows.map((item) => item.status)).toEqual(['VALID', 'EXISTING', 'INVALID'])
    expect(summary.importTrend).toHaveLength(14)
    expect(summary.importTrend[0]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(summary.files).toEqual([
      { provider: 'LOCAL', count: 2, bytes: '15' },
      { provider: 'QINIU_S3', count: 1, bytes: '7' },
    ])
    expect(summary.recentAuditLogs[0]).toMatchObject({
      id: 'audit-1',
      actorName: '管理员',
    })
    expect(summary.recentImportJobs[0]).toMatchObject({ id: 'job-1', fileName: 'students.xlsx' })

    const userWhere = whereOf(harness.calls, 'user', 'count', isTotalUserCount)
    const batchWhere = whereOf(harness.calls, 'graduationBatch', 'count')
    const auditWhere = whereOf(harness.calls, 'auditLog', 'findMany')
    const fileWhere = whereOf(harness.calls, 'fileObject', 'findMany')

    expect(JSON.stringify(userWhere)).toContain(JSON.stringify(ORG_IDS))
    expect((batchWhere['AND'] as Args[])[0]).toEqual({ deletedAt: null })
    expect(batchWhere['status']).toBe('DRAFT')
    expect(JSON.stringify(batchWhere)).toContain(JSON.stringify(ORG_IDS))
    expect(auditWhere['OR']).toEqual([
      { scopeOrgUnitId: { in: ORG_IDS } },
      { actorUserId: USER_ID },
    ])
    expect(JSON.stringify(fileWhere)).toContain(JSON.stringify(ORG_IDS))
    expect(fileWhere['AND']).toBeDefined()
  })

  it('无法解析范围时只统计本人数据，不泄露全量', async () => {
    const harness = createHarness({})

    await harness.service.summary(USER_ID, QUERY)

    expect(whereOf(harness.calls, 'user', 'count', isTotalUserCount)).toEqual({
      deletedAt: null,
      id: USER_ID,
    })
    expect(whereOf(harness.calls, 'studentProfile', 'count')).toEqual({ userId: USER_ID })
    expect(whereOf(harness.calls, 'personnelProfile', 'count')).toEqual({ userId: USER_ID })
    expect(whereOf(harness.calls, 'graduationBatch', 'count')).toMatchObject({
      deletedAt: null,
      createdById: USER_ID,
    })
    expect(whereOf(harness.calls, 'importJob', 'findMany', isTrendQuery)).toEqual({
      createdById: USER_ID,
      createdAt: { gte: expect.any(Date), lt: expect.any(Date) },
    })
    expect(whereOf(harness.calls, 'importJob', 'findMany', isRecentJobQuery)).toEqual({
      createdById: USER_ID,
    })
    expect(whereOf(harness.calls, 'auditLog', 'findMany')).toEqual({ actorUserId: USER_ID })
    expect(whereOf(harness.calls, 'fileObject', 'findMany')).toEqual({
      status: { not: 'DELETED' },
      uploadedById: USER_ID,
    })
    expect(whereOf(harness.calls, 'importRow', 'count')).toEqual({
      job: { createdById: USER_ID },
      status: 'VALID',
    })
  })

  it('GLOBAL 范围不加组织条件，仍保留业务前置条件', async () => {
    const harness = createHarness(scopesFor('ALL'))

    await harness.service.summary(USER_ID, QUERY)

    const batchWhere = whereOf(harness.calls, 'graduationBatch', 'count')
    const fileWhere = whereOf(harness.calls, 'fileObject', 'findMany')
    const auditWhere = whereOf(harness.calls, 'auditLog', 'findMany')
    const trendWhere = whereOf(harness.calls, 'importJob', 'findMany', isTrendQuery)

    expect(batchWhere).toMatchObject({ deletedAt: null })
    expect(batchWhere['status']).toBe('DRAFT')
    expect(batchWhere['OR']).toBeUndefined()
    expect(fileWhere).toEqual({ status: { not: 'DELETED' } })
    expect(auditWhere).toEqual({})
    expect(trendWhere).toEqual({ createdAt: { gte: expect.any(Date), lt: expect.any(Date) } })

    for (const call of harness.calls) {
      expect(JSON.stringify(call.args['where'] ?? {})).not.toContain('orgUnitIds')
    }
  })
})
