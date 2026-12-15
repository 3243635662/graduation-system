import { BadRequestException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { ImportCenterService } from './import-center.service.js'
import type { ImportHandler, ImportRowVerdict } from './import-handler.js'
import type { ImportJobService } from './import-job.service.js'

function handlerFixture(verdict: ImportRowVerdict) {
  return {
    type: 'PERSONNEL_ROSTER' as const,
    columns: [{ key: 'employeeNo', header: '工号', required: true }],
    guideLines: ['说明'],
    requiresBatch: false,
    validatePreview: vi.fn(async () => [verdict]),
    confirm: vi.fn(async () => ({ insertedRows: 1, skippedRows: 0 })),
  } satisfies ImportHandler
}

function harness(handler: ImportHandler) {
  const prisma = {
    $transaction: async (callback: (tx: unknown) => unknown) => callback(prisma),
    organizationUnit: {
      findFirst: vi.fn(async () => ({ id: 'org-school' })),
    },
  }
  const jobs = {
    createWithRows: vi.fn(async () => ({
      id: 'job-1',
      type: handler.type,
      status: 'PREVIEWED',
      batchId: null,
      totalRows: 1,
      validRows: 1,
      invalidRows: 0,
      existingRows: 0,
      insertedRows: 0,
      skippedRows: 0,
      fileId: null,
      fileName: 'staff.csv',
      fileSizeBytes: BigInt(csv.byteLength),
      fileSha256: null,
      provider: 'LOCAL',
      sheetNames: [],
      parseErrors: [],
      errorMessage: null,
      createdById: 'actor-1',
      createdAt: new Date(),
      previewedAt: new Date(),
      confirmedAt: null,
      completedAt: null,
    })),
    findById: vi.fn(async () => ({
      id: 'job-1',
      type: handler.type,
      status: 'PREVIEWED',
      version: 0,
      batchId: null,
    })),
    listRows: vi.fn(async () => ({ list: [], total: 0, page: 1, pageSize: 50, pageCount: 0 })),
    listAllRows: vi.fn(
      async (): Promise<Awaited<ReturnType<ImportJobService['listAllRows']>>> => [],
    ),
    listRowsByStatus: vi.fn(async () => []),
    claimForConfirm: vi.fn(async () => true),
    markSucceeded: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    markCancelled: vi.fn(async () => ({ id: 'job-1' })),
    findDetail: vi.fn(async () => ({ id: 'job-1' })),
    listJobs: vi.fn(async () => ({
      list: [],
      total: 0,
      page: 1,
      pageSize: 50,
      pageCount: 0,
    })),
    saveRowEdits: vi.fn(async () => undefined),
    saveVerdicts: vi.fn(async () => ({ id: 'job-1' })),
  }
  const audit = { record: vi.fn(async () => ({})) }
  const scope = {
    assertOrgUnitAccess: vi.fn(async () => undefined),
    resolve: vi.fn(
      async (): Promise<
        { kind: 'ALL' } | { kind: 'SUBTREE'; orgUnitIds: string[] } | { kind: 'NONE' }
      > => ({
        kind: 'ALL',
      }),
    ),
    findPermissionAssignments: vi.fn(async () => []),
  }

  const service = new ImportCenterService(
    prisma as unknown as PrismaService,
    jobs as unknown as ImportJobService,
    audit as unknown as AuditService,
    scope as unknown as OrganizationScopeService,
    [handler],
  )

  return { service, jobs, audit, scope, handler }
}

const csv = Buffer.from('\uFEFF工号\r\nT001\r\n', 'utf8')

describe('ImportCenterService', () => {
  it('按类型选择处理器，预览只落任务不写业务数据', async () => {
    const handler = handlerFixture({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      entityId: null,
    })
    const { service, jobs, audit } = harness(handler)

    const result = await service.preview({
      type: 'PERSONNEL_ROSTER',
      actorUserId: 'actor-1',
      batchId: null,
      fileName: 'staff.csv',
      mimeType: 'text/csv',
      buffer: csv,
    })

    expect(result.job.id).toBe('job-1')
    expect(handler.validatePreview).toHaveBeenCalledTimes(1)
    expect(handler.confirm).not.toHaveBeenCalled()
    expect(jobs.createWithRows).toHaveBeenCalledTimes(1)
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'import.center.preview' }),
    )
  })

  it('确认阶段调用对应业务处理器写入，并标记任务成功', async () => {
    const handler = handlerFixture({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      entityId: null,
    })
    const { service, jobs, audit } = harness(handler)

    const result = await service.confirm({ jobId: 'job-1', actorUserId: 'actor-1' })

    expect(handler.confirm).toHaveBeenCalledTimes(1)
    expect(jobs.markSucceeded).toHaveBeenCalledWith('job-1', {
      insertedRows: 1,
      skippedRows: 0,
    })
    expect(result.insertedRows).toBe(1)
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'import.center.confirm' }),
    )
  })

  it('编辑预览行时保存改动并整批重校验', async () => {
    const handler = handlerFixture({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      entityId: null,
    })
    const { service, jobs } = harness(handler)

    jobs.listAllRows.mockResolvedValue([
      {
        id: 'row-1',
        jobId: 'job-1',
        rowNumber: 2,
        sheetName: null,
        rawData: { 工号: 'T001' },
        normalizedData: { employeeNo: 'T001' },
        status: 'VALID' as const,
        errorCode: null,
        errorMessage: null,
        studentProfileId: null,
        createdAt: new Date(),
      },
    ])

    await service.editRows({
      jobId: 'job-1',
      actorUserId: 'actor-1',
      version: 0,
      edits: [{ rowNumber: 2, values: { employeeNo: 'T002' } }],
    })

    expect(jobs.saveRowEdits).toHaveBeenCalledWith(
      'job-1',
      expect.arrayContaining([
        expect.objectContaining({
          rowNumber: 2,
          normalized: expect.objectContaining({ employeeNo: 'T002' }),
        }),
      ]),
    )
    expect(handler.validatePreview).toHaveBeenCalledTimes(1)
    expect(jobs.saveVerdicts).toHaveBeenCalledTimes(1)
  })

  it('未注册的业务类型被拒绝', async () => {
    const { service } = harness(
      handlerFixture({
        status: 'VALID',
        errorCode: null,
        errorMessage: null,
        entityId: null,
      }),
    )

    expect(() => service.handlerFor('ROLE_ASSIGNMENT')).toThrow(BadRequestException)
  })

  it('非全校范围时不能读取他人创建的导入任务', async () => {
    const handler = handlerFixture({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      entityId: null,
    })
    const { service, jobs, scope } = harness(handler)

    scope.resolve.mockResolvedValue({ kind: 'SUBTREE', orgUnitIds: ['org-1'] })
    jobs.findById.mockResolvedValue({
      id: 'job-1',
      type: 'PERSONNEL_ROSTER',
      status: 'PREVIEWED',
      version: 0,
      batchId: null,
      createdById: 'someone-else',
    } as never)

    await expect(service.detail('actor-1', 'job-1')).rejects.toMatchObject({
      response: { code: 40300 },
    })
    await expect(service.rows('actor-1', 'job-1', { page: 1, pageSize: 50 })).rejects.toMatchObject(
      {
        response: { code: 40300 },
      },
    )
    await expect(service.errorReport('actor-1', 'job-1')).rejects.toMatchObject({
      response: { code: 40300 },
    })
  })

  it('历史列表：全校范围可看全部，非全校只看本人创建', async () => {
    const handler = handlerFixture({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      entityId: null,
    })
    const { service, jobs, scope } = harness(handler)
    const listJobs = jobs.listJobs

    await service.listJobs('admin', 'PERSONNEL_ROSTER', { page: 1, pageSize: 50 })
    expect(listJobs).toHaveBeenCalledWith({
      type: 'PERSONNEL_ROSTER',
      createdById: undefined,
      page: 1,
      pageSize: 50,
    })

    scope.resolve.mockResolvedValue({ kind: 'SUBTREE', orgUnitIds: ['org-1'] })
    await service.listJobs('manager', 'PERSONNEL_ROSTER', { page: 1, pageSize: 50 })
    expect(listJobs).toHaveBeenLastCalledWith({
      type: 'PERSONNEL_ROSTER',
      createdById: 'manager',
      page: 1,
      pageSize: 50,
    })
  })
})
