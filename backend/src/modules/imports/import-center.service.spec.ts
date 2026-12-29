import { Readable } from 'node:stream'

import { BadRequestException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { FilesService } from '../files/files.service.js'
import type { MenuCacheInvalidatorService } from '../menus/menu-cache-invalidator.service.js'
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
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(prisma)),
    organizationUnit: {
      findFirst: vi.fn(async () => ({ id: 'org-school' })),
    },
    importJob: {
      delete: vi.fn(async () => undefined),
      count: vi.fn(async () => 1),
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
  const audit = { record: vi.fn(async (_input: unknown) => ({})) }
  const files = {
    uploadImportSource: vi.fn(async () => ({
      id: 'file-1',
      sha256: 'a'.repeat(64),
      provider: 'QINIU_S3' as const,
      originalName: 'staff.csv',
      mimeType: 'text/csv',
    })),
    deleteFile: vi.fn(async () => ({ id: 'file-1', status: 'DELETED' })),
    openReadStream: vi.fn(async () => ({
      file: { originalName: 'staff.csv', mimeType: 'text/csv' },
      result: {
        stream: Readable.from(Buffer.from('csv')),
        totalSize: 3,
        contentLength: 3,
        partial: false,
        contentType: 'text/csv',
      },
    })),
  }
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

  const menuCacheInvalidator = {
    invalidate: vi.fn(async () => true),
  }

  const service = new ImportCenterService(
    prisma as unknown as PrismaService,
    jobs as unknown as ImportJobService,
    audit as unknown as AuditService,
    scope as unknown as OrganizationScopeService,
    files as unknown as FilesService,
    menuCacheInvalidator as unknown as MenuCacheInvalidatorService,
    [handler],
  )

  return { service, jobs, audit, scope, files, prisma, handler, menuCacheInvalidator }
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
      expect.objectContaining({
        action: 'import.center.preview',
        after: expect.objectContaining({ batchId: null }),
      }),
    )
    expect(audit.record.mock.calls[0]?.[0]).not.toHaveProperty('scopeOrgUnitId')
  })

  it('确认阶段调用对应业务处理器写入，并标记任务成功', async () => {
    const handler = handlerFixture({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      entityId: null,
    })
    const { service, jobs, audit, prisma, menuCacheInvalidator } = harness(handler)

    const result = await service.confirm({ jobId: 'job-1', actorUserId: 'actor-1' })

    expect(handler.confirm).toHaveBeenCalledTimes(1)
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10_000,
      timeout: 120_000,
    })
    expect(jobs.markSucceeded).toHaveBeenCalledWith('job-1', {
      insertedRows: 1,
      skippedRows: 0,
    })
    expect(result.insertedRows).toBe(1)
    expect(menuCacheInvalidator.invalidate).toHaveBeenCalledWith(
      'import.center.confirm:PERSONNEL_ROSTER',
    )
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'import.center.confirm',
        after: expect.objectContaining({ batchId: null }),
      }),
    )
    expect(audit.record.mock.calls[0]?.[0]).not.toHaveProperty('scopeOrgUnitId')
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
    await expect(service.invalidRows('actor-1', 'job-1')).rejects.toMatchObject({
      response: { code: 40300 },
    })
    await expect(service.sourceFile('actor-1', 'job-1')).rejects.toMatchObject({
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

  it('预览先把原始文件写入当前存储，任务记录真实位置', async () => {
    const { service, jobs, files } = harness(
      handlerFixture({
        status: 'VALID',
        errorCode: null,
        errorMessage: null,
        entityId: null,
      }),
    )

    await service.preview({
      type: 'PERSONNEL_ROSTER',
      actorUserId: 'actor-1',
      batchId: null,
      fileName: 'staff.csv',
      mimeType: 'text/csv',
      buffer: csv,
    })

    expect(files.uploadImportSource).toHaveBeenCalledWith({
      actorUserId: 'actor-1',
      originalName: 'staff.csv',
      buffer: csv,
    })
    expect(jobs.createWithRows).toHaveBeenCalledWith(
      expect.objectContaining({
        fileId: 'file-1',
        fileSha256: 'a'.repeat(64),
        provider: 'QINIU_S3',
      }),
      expect.anything(),
    )
  })

  it('源文件写入失败时导入终止且不创建任务', async () => {
    const { service, jobs, files } = harness(
      handlerFixture({
        status: 'VALID',
        errorCode: null,
        errorMessage: null,
        entityId: null,
      }),
    )
    files.uploadImportSource.mockRejectedValueOnce(new Error('对象写入失败'))

    await expect(
      service.preview({
        type: 'PERSONNEL_ROSTER',
        actorUserId: 'actor-1',
        batchId: null,
        fileName: 'staff.csv',
        mimeType: 'text/csv',
        buffer: csv,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 50000,
        message: expect.stringContaining('导入源文件写入存储失败'),
      }),
    })
    expect(jobs.createWithRows).not.toHaveBeenCalled()
  })

  it('可读取原文件流；任务没有源文件时给出明确提示', async () => {
    const { service, jobs, files } = harness(
      handlerFixture({
        status: 'VALID',
        errorCode: null,
        errorMessage: null,
        entityId: null,
      }),
    )
    jobs.findById.mockResolvedValue({
      id: 'job-1',
      type: 'PERSONNEL_ROSTER',
      status: 'PREVIEWED',
      version: 0,
      batchId: null,
      createdById: 'actor-1',
      fileId: 'file-1',
    } as never)

    const { file } = await service.sourceFile('actor-1', 'job-1')

    expect(file.originalName).toBe('staff.csv')
    expect(files.openReadStream).toHaveBeenCalledWith('file-1', {
      authorize: expect.any(Function),
    })

    jobs.findById.mockResolvedValue({
      id: 'job-1',
      type: 'PERSONNEL_ROSTER',
      status: 'PREVIEWED',
      version: 0,
      batchId: null,
      createdById: 'actor-1',
      fileId: null,
    } as never)

    await expect(service.sourceFile('actor-1', 'job-1')).rejects.toThrow(
      '该导入记录没有可下载的原始文件',
    )
  })

  describe('deleteJob', () => {
    const mockJob = (overrides: Record<string, unknown> = {}) =>
      ({
        id: 'job-1',
        type: 'PERSONNEL_ROSTER',
        status: 'SUCCEEDED',
        version: 0,
        batchId: null,
        createdById: 'actor-1',
        fileId: 'file-1',
        fileName: 'staff.csv',
        provider: 'QINIU_S3',
        ...overrides,
      }) as never

    const newHarness = () => {
      const base = harness(
        handlerFixture({
          status: 'VALID',
          errorCode: null,
          errorMessage: null,
          entityId: null,
        }),
      )
      base.jobs.findById.mockResolvedValue(mockJob())
      return base
    }

    it('上传者删除记录时同步删除源文件', async () => {
      const { service, files, prisma, audit } = newHarness()

      const result = await service.deleteJob('actor-1', 'job-1')

      expect(result).toEqual({ id: 'job-1' })
      expect(files.deleteFile).toHaveBeenCalledWith(
        'file-1',
        expect.objectContaining({ actor: { type: 'USER', userId: 'actor-1' } }),
      )
      expect(prisma.importJob.delete).toHaveBeenCalledWith({ where: { id: 'job-1' } })
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'import.center.delete' }),
      )
    })

    it('非上传者不能删除他人记录', async () => {
      const { service, files, prisma } = newHarness()

      await expect(service.deleteJob('someone-else', 'job-1')).rejects.toMatchObject({
        response: { code: 40300, message: '只能删除本人创建的导入记录' },
      })
      expect(files.deleteFile).not.toHaveBeenCalled()
      expect(prisma.importJob.delete).not.toHaveBeenCalled()
    })

    it('导入进行中的任务不能删除', async () => {
      const { service, jobs, files } = newHarness()
      jobs.findById.mockResolvedValue(mockJob({ status: 'IMPORTING' }))

      await expect(service.deleteJob('actor-1', 'job-1')).rejects.toThrow(
        '导入进行中的任务不能删除',
      )
      expect(files.deleteFile).not.toHaveBeenCalled()
    })

    it('源文件删除失败时保留导入记录', async () => {
      const { service, files, prisma } = newHarness()
      files.deleteFile.mockRejectedValueOnce(new Error('删除物理对象失败'))

      await expect(service.deleteJob('actor-1', 'job-1')).rejects.toThrow(
        '源文件删除失败，导入记录未删除',
      )
      expect(prisma.importJob.delete).not.toHaveBeenCalled()
    })

    it('没有源文件的历史记录仍可删除', async () => {
      const { service, jobs, files, prisma } = newHarness()
      jobs.findById.mockResolvedValue(mockJob({ fileId: null }))

      await service.deleteJob('actor-1', 'job-1')

      expect(files.deleteFile).not.toHaveBeenCalled()
      expect(prisma.importJob.delete).toHaveBeenCalledWith({ where: { id: 'job-1' } })
    })
  })
})
