import { ConflictException, Injectable } from '@nestjs/common'

import type {
  ImportJobStatus,
  ImportRowStatus,
  ImportType,
  Prisma,
} from '../../../generated/prisma/client.js'
import type { ImportJobModel, ImportRowModel } from '../../../generated/prisma/models.js'
import { paginate } from '../../common/utils/pagination.util.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import {
  toImportJobDto,
  toImportRowDto,
  type ImportJobDto,
  type ImportRowDto,
} from './import-job.types.js'
import type { ParseIssue } from './spreadsheet.parser.js'

export interface CreateImportJobInput {
  type: ImportType
  batchId: string | null
  fileId: string | null
  fileName: string
  fileSizeBytes: bigint
  fileSha256: string | null
  provider: 'LOCAL' | 'QINIU_S3'
  createdById: string
  status: ImportJobStatus
  sheetNames: string[]
  parseErrors: ParseIssue[]
  errorMessage: string | null
}

/**
 * 通用导入行种子。
 *
 * 只描述「物理行 + 规范化数据 + 校验结论」，不绑定任何业务字段；
 * 各导入处理器自行决定 normalized 的键含义。
 */
export interface ImportRowSeed {
  rowNumber: number
  sheetName: string | null
  raw: Record<string, string>
  normalized: Record<string, unknown>
  status: ImportRowStatus
  errorCode: string | null
  errorMessage: string | null
  studentProfileId: string | null
}

export interface ImportRowEditSeed {
  rowNumber: number
  raw: Record<string, string>
  normalized: Record<string, unknown>
}

/** 整批重校验后的行结论，按物理行号回写 */
export interface ImportRowVerdictSeed {
  rowNumber: number
  status: ImportRowStatus
  errorCode: string | null
  errorMessage: string | null
  entityId: string | null
}

/**
 * 通用导入任务持久化。
 *
 * 只负责 ImportJob / ImportRow 的读写与状态流转，不包含任何业务解析规则；
 * 业务模块（学生名单导入）负责校验与写入。
 */
@Injectable()
export class ImportJobService {
  constructor(private readonly prisma: PrismaService) {}

  /** 任务与行记录同事务写入：预览数据必须整体可见 */
  async createWithRows(
    input: CreateImportJobInput,
    seeds: ImportRowSeed[],
  ): Promise<ImportJobModel> {
    const counts = countSeeds(seeds)

    return this.prisma.$transaction(async (tx) => {
      const job = await tx.importJob.create({
        data: {
          type: input.type,
          status: input.status,
          batchId: input.batchId,
          fileId: input.fileId,
          fileName: input.fileName,
          fileSizeBytes: input.fileSizeBytes,
          fileSha256: input.fileSha256,
          provider: input.provider,
          totalRows: seeds.length,
          validRows: counts.valid,
          existingRows: counts.existing,
          invalidRows: counts.invalid,
          insertedRows: 0,
          skippedRows: 0,
          sheetNames: input.sheetNames as unknown as Prisma.InputJsonValue,
          parseErrors: input.parseErrors as unknown as Prisma.InputJsonValue,
          errorMessage: input.errorMessage,
          createdById: input.createdById,
          previewedAt: input.status === 'PREVIEWED' ? new Date() : null,
        },
      })

      if (seeds.length > 0) {
        await tx.importRow.createMany({
          data: seeds.map((seed) => ({
            jobId: job.id,
            rowNumber: seed.rowNumber,
            sheetName: seed.sheetName,
            rawData: seed.raw,
            normalizedData: seed.normalized as unknown as Prisma.InputJsonValue,
            status: seed.status,
            errorCode: seed.errorCode,
            errorMessage: seed.errorMessage,
            studentProfileId: seed.studentProfileId,
          })),
        })
      }

      return job
    })
  }

  /** 保存行内编辑后的原始值；校验结论由后续整批重校验统一回写 */
  async saveRowEdits(jobId: string, seeds: ImportRowEditSeed[]): Promise<void> {
    if (seeds.length === 0) return

    await this.prisma.$transaction(
      async (tx) => {
        await Promise.all(
          seeds.map((seed) =>
            tx.importRow.update({
              where: { jobId_rowNumber: { jobId, rowNumber: seed.rowNumber } },
              data: {
                rawData: seed.raw as unknown as Prisma.InputJsonValue,
                normalizedData: seed.normalized as unknown as Prisma.InputJsonValue,
              },
            }),
          ),
        )
      },
      { maxWait: 10_000, timeout: 60_000 },
    )
  }

  /**
   * 整批回写重校验结论，并重算任务聚合计数。
   * expectedVersion 存在时用 CAS 校验乐观锁并递增版本。
   */
  async saveVerdicts(
    jobId: string,
    verdicts: ImportRowVerdictSeed[],
    expectedVersion?: number,
  ): Promise<ImportJobModel> {
    const counts = { valid: 0, existing: 0, invalid: 0 }

    for (const verdict of verdicts) {
      if (verdict.status === 'VALID') counts.valid += 1
      else if (verdict.status === 'EXISTING') counts.existing += 1
      else counts.invalid += 1
    }

    return this.prisma.$transaction(
      async (tx) => {
        await Promise.all(
          verdicts.map((verdict) =>
            tx.importRow.update({
              where: { jobId_rowNumber: { jobId, rowNumber: verdict.rowNumber } },
              data: {
                status: verdict.status,
                errorCode: verdict.errorCode,
                errorMessage: verdict.errorMessage,
                studentProfileId: verdict.entityId,
              },
            }),
          ),
        )

        const data = {
          validRows: counts.valid,
          existingRows: counts.existing,
          invalidRows: counts.invalid,
        }

        if (expectedVersion === undefined) {
          return tx.importJob.update({ where: { id: jobId }, data })
        }

        const claimed = await tx.importJob.updateMany({
          where: { id: jobId, version: expectedVersion },
          data: { ...data, version: { increment: 1 } },
        })

        if (claimed.count === 0) {
          throw new ConflictException('导入任务已被其他操作更新，请刷新后重试')
        }

        return tx.importJob.findUniqueOrThrow({ where: { id: jobId } })
      },
      { maxWait: 10_000, timeout: 60_000 },
    )
  }

  async findById(id: string): Promise<ImportJobModel | null> {
    return this.prisma.importJob.findUnique({ where: { id } })
  }

  async findDetail(id: string): Promise<ImportJobDto | null> {
    const job = await this.findById(id)

    return job === null ? null : toImportJobDto(job)
  }

  /** 按业务类型分页列出导入历史；createdById 存在时只列本人创建的记录 */
  async listJobs(query: {
    type: ImportType
    createdById?: string
    page: number
    pageSize: number
  }): Promise<{
    list: ImportJobDto[]
    total: number
    page: number
    pageSize: number
    pageCount: number
  }> {
    const where = {
      type: query.type,
      ...(query.createdById === undefined ? {} : { createdById: query.createdById }),
    }

    const result = await paginate(
      query,
      (args) => this.prisma.importJob.findMany({ where, orderBy: { createdAt: 'desc' }, ...args }),
      () => this.prisma.importJob.count({ where }),
    )

    return { ...result, list: result.list.map(toImportJobDto) }
  }

  async listByBatch(
    batchId: string,
    query: { page: number; pageSize: number; createdById?: string },
  ): Promise<{
    list: ImportJobDto[]
    total: number
    page: number
    pageSize: number
    pageCount: number
  }> {
    const where = {
      batchId,
      ...(query.createdById === undefined ? {} : { createdById: query.createdById }),
    }

    const result = await paginate(
      query,
      (args) => this.prisma.importJob.findMany({ where, orderBy: { createdAt: 'desc' }, ...args }),
      () => this.prisma.importJob.count({ where }),
    )

    return { ...result, list: result.list.map(toImportJobDto) }
  }

  async listRows(
    jobId: string,
    query: { page: number; pageSize: number; status?: ImportRowStatus },
  ): Promise<{
    list: ImportRowDto[]
    total: number
    page: number
    pageSize: number
    pageCount: number
  }> {
    const where = { jobId, ...(query.status === undefined ? {} : { status: query.status }) }

    const result = await paginate(
      query,
      (args) => this.prisma.importRow.findMany({ where, orderBy: { rowNumber: 'asc' }, ...args }),
      () => this.prisma.importRow.count({ where }),
    )

    return { ...result, list: result.list.map(toImportRowDto) }
  }

  async listAllRows(jobId: string): Promise<ImportRowModel[]> {
    return this.prisma.importRow.findMany({ where: { jobId }, orderBy: { rowNumber: 'asc' } })
  }

  async listRowsByStatus(jobId: string, status: ImportRowStatus): Promise<ImportRowModel[]> {
    return this.prisma.importRow.findMany({
      where: { jobId, status },
      orderBy: { rowNumber: 'asc' },
    })
  }

  /**
   * 确认前的状态占用（CAS）。
   *
   * 只有 PREVIEWED 能进入 IMPORTING：重复点击与并发确认只有一个成功。
   */
  async claimForConfirm(jobId: string): Promise<boolean> {
    const claimed = await this.prisma.importJob.updateMany({
      where: { id: jobId, status: 'PREVIEWED' },
      data: { status: 'IMPORTING', confirmedAt: new Date() },
    })

    return claimed.count === 1
  }

  async markSucceeded(
    jobId: string,
    counts: { insertedRows: number; skippedRows: number },
    tx?: Pick<Prisma.TransactionClient, 'importJob'>,
  ): Promise<void> {
    const client = tx ?? this.prisma

    await client.importJob.update({
      where: { id: jobId },
      data: {
        status: 'SUCCEEDED',
        insertedRows: counts.insertedRows,
        skippedRows: counts.skippedRows,
        completedAt: new Date(),
        errorMessage: null,
      },
    })
  }

  async markFailed(jobId: string, errorMessage: string): Promise<void> {
    await this.prisma.importJob.update({
      where: { id: jobId },
      data: { status: 'FAILED', errorMessage: errorMessage.slice(0, 500), completedAt: new Date() },
    })
  }

  async markCancelled(jobId: string): Promise<ImportJobModel | null> {
    const claimed = await this.prisma.importJob.updateMany({
      where: { id: jobId, status: { in: ['PENDING', 'VALIDATING', 'PREVIEWED'] } },
      data: { status: 'CANCELLED', completedAt: new Date() },
    })

    if (claimed.count === 0) return null

    return this.findById(jobId)
  }
}

function countSeeds(seeds: ImportRowSeed[]): { valid: number; existing: number; invalid: number } {
  let valid = 0
  let existing = 0
  let invalid = 0

  for (const seed of seeds) {
    if (seed.status === 'VALID') valid += 1
    else if (seed.status === 'EXISTING') existing += 1
    else invalid += 1
  }

  return { valid, existing, invalid }
}
