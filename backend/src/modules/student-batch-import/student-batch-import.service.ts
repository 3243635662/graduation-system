import { Readable } from 'node:stream'

import { PermissionCode } from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import type { Request } from 'express'

import type { ImportRowStatus, Prisma } from '../../../generated/prisma/client.js'
import type { ImportJobModel } from '../../../generated/prisma/models.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { GraduationBatchService } from '../batches/graduation-batch.service.js'
import { FilesService } from '../files/files.service.js'
import { buildImportErrorReportXlsx } from '../imports/import-error-report.js'
import {
  ImportJobService,
  type ImportRowSeed,
  type ImportRowVerdictSeed,
} from '../imports/import-job.service.js'
import {
  toImportJobDto,
  toImportRowDto,
  type ImportJobDto,
  type ImportRowDto,
} from '../imports/import-job.types.js'
import {
  applyImportRowEdits,
  PARSE_LEVEL_ERROR_CODES,
  type ImportRowEdit,
} from '../imports/import-row-edits.js'
import {
  EFFECTIVE_BATCH_STATUSES,
  ROSTER_IMPORT_ERROR,
  loadRosterImportLimits,
  type RosterImportLimits,
} from '../imports/import.constants.js'
import {
  validateRosterRow,
  type RosterValidationContext,
  type StudentCandidate,
} from '../imports/roster-validation.js'
import { parseRosterSpreadsheet, type ParsedRosterRow } from '../imports/spreadsheet.parser.js'
import { parseRosterSpreadsheetStream } from '../imports/streaming-parser.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'

const IMPORT_PURPOSE = 'STUDENT_BATCH_IMPORT_SOURCE' as const

export interface StudentImportPreview {
  job: ImportJobDto
  rows: ImportRowDto[]
}

export interface StudentImportConfirmResult {
  jobId: string
  status: string
  totalRows: number
  insertedRows: number
  skippedRows: number
  invalidRows: number
  completedAt: string | null
}

/**
 * 批次学生名单导入。
 *
 * 职责边界：
 * - 文件上传/读取/删除全部走 FilesService 与 StorageProvider 抽象，本服务不接触 SDK 或文件系统；
 * - 预览数据保存在服务端（ImportRow），确认接口只接收 jobId；
 * - 确认写入在单事务内完成，任何有效行写入失败整体回滚；
 * - 不创建账号、不修改学生档案，只建立批次参与关系。
 */
@Injectable()
export class StudentBatchImportService {
  private readonly logger = new Logger(StudentBatchImportService.name)
  private readonly limits: RosterImportLimits = loadRosterImportLimits()

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly jobs: ImportJobService,
    private readonly batches: GraduationBatchService,
    private readonly scopeService: OrganizationScopeService,
    private readonly audit: AuditService,
  ) {}

  /** 上传 → 解析 → 逐行校验 → 保存预览 */
  async preview(input: {
    actorUserId: string
    batchId: string
    req: Request
    ipAddress?: string | null
    userAgent?: string | null
  }): Promise<StudentImportPreview> {
    await this.batches.assertImportable(input.batchId)

    const allowedClassIds = await this.resolveAllowedClassIds(
      input.actorUserId,
      PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT,
    )

    const uploaded = await this.files.uploadFromMultipart({
      actorUserId: input.actorUserId,
      purpose: IMPORT_PURPOSE,
      req: input.req,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    })

    const parsed =
      uploaded.extension === 'csv'
        ? await parseRosterSpreadsheetStream(
            await this.openUploadedFileStream(uploaded.id, input.actorUserId),
            uploaded.extension,
            this.limits,
          )
        : await parseRosterSpreadsheet(
            await this.readUploadedFile(uploaded.id, input.actorUserId),
            uploaded.extension,
            this.limits,
          )

    if (parsed.issues.length > 0) {
      const failed = await this.jobs.createWithRows(
        {
          type: 'STUDENT_BATCH_ROSTER',
          batchId: input.batchId,
          fileId: uploaded.id,
          fileName: uploaded.originalName,
          fileSizeBytes: BigInt(uploaded.sizeBytes),
          fileSha256: uploaded.sha256,
          provider: uploaded.provider,
          createdById: input.actorUserId,
          status: 'FAILED',
          sheetNames: parsed.sheetNames,
          parseErrors: parsed.issues,
          errorMessage: parsed.issues[0]?.message ?? '文件解析失败',
        },
        [],
      )

      await this.recordAudit(input.actorUserId, failed.id, input.batchId, 'FAILURE', {
        errorCode: parsed.issues[0]?.code ?? ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID,
      })

      // 解析失败立即清理临时源文件，任务快照保留
      await this.deleteSourceFile(uploaded.id, input.actorUserId)

      return { job: toImportJobDto(failed), rows: [] }
    }

    const context = await this.buildValidationContext(input.batchId, parsed.rows, allowedClassIds)
    const seen = new Set<string>()
    const seeds: ImportRowSeed[] = parsed.rows.map((row) => {
      const verdict = validateRosterRow(row, context, seen)

      return {
        rowNumber: row.rowNumber,
        sheetName: row.sheetName,
        raw: row.raw,
        normalized: row.normalized,
        status: verdict.status,
        errorCode: verdict.errorCode,
        errorMessage: verdict.errorMessage,
        studentProfileId: verdict.studentProfileId,
      }
    })

    const job = await this.jobs.createWithRows(
      {
        type: 'STUDENT_BATCH_ROSTER',
        batchId: input.batchId,
        fileId: uploaded.id,
        fileName: uploaded.originalName,
        fileSizeBytes: BigInt(uploaded.sizeBytes),
        fileSha256: uploaded.sha256,
        provider: uploaded.provider,
        createdById: input.actorUserId,
        status: 'PREVIEWED',
        sheetNames: parsed.sheetNames,
        parseErrors: [],
        errorMessage: null,
      },
      seeds,
    )

    await this.recordAudit(input.actorUserId, job.id, input.batchId, 'SUCCESS', {
      totalRows: job.totalRows,
      validRows: job.validRows,
      invalidRows: job.invalidRows,
    })

    const rows = await this.jobs.listRows(job.id, {
      page: 1,
      pageSize: this.limits.maxPreviewRows,
    })

    return { job: toImportJobDto(job), rows: rows.list }
  }

  /** 保存预览行的单元格改动，并按当前批次数据整批重跑校验（含文件内去重） */
  async editRows(
    actorUserId: string,
    jobId: string,
    edits: ImportRowEdit[],
    version: number,
  ): Promise<{ job: ImportJobDto; rows: ImportRowDto[] }> {
    const job = await this.requireJob(actorUserId, jobId)

    if (job.batchId === null) throw new BadRequestException('导入任务缺少批次信息')
    if (job.status !== 'PREVIEWED') {
      throw new ConflictException(`导入任务当前状态 ${job.status} 不允许编辑`)
    }
    if (job.version !== version) {
      throw new ConflictException('导入任务已被其他操作更新，请刷新后重试')
    }

    const headerByKey: Readonly<Record<string, string>> = {
      studentNo: '学号',
      realName: '姓名',
      departmentCode: '学院编码',
      majorCode: '专业编码',
      classCode: '班级编码',
    }
    const rows = await this.jobs.listAllRows(jobId)
    const seeds = applyImportRowEdits(rows, edits, {
      allowedKeys: Object.keys(headerByKey),
      headerByKey,
      nullableKeys: ['realName', 'departmentCode', 'majorCode', 'classCode'],
    })

    await this.jobs.saveRowEdits(jobId, seeds)

    const updatedRows = seeds.length > 0 ? await this.jobs.listAllRows(jobId) : rows
    const parsedRows = updatedRows.map(toParsedRow)
    const allowedClassIds = await this.resolveAllowedClassIds(
      actorUserId,
      PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT,
    )
    const context = await this.buildValidationContext(job.batchId, parsedRows, allowedClassIds)
    const changedRowNumbers = new Set(seeds.map((seed) => seed.rowNumber))
    const changedStudentNos = new Set(
      parsedRows
        .filter((row) => changedRowNumbers.has(row.rowNumber))
        .map((row) => row.normalized.studentNo),
    )
    const affectedIndices = parsedRows.flatMap((row, index) => {
      const affected =
        changedRowNumbers.has(row.rowNumber) || changedStudentNos.has(row.normalized.studentNo)

      return affected ? [index] : []
    })
    const seen = new Set<string>()
    const affectedVerdicts = new Map<number, ReturnType<typeof validateRosterRow>>()

    for (const index of affectedIndices) {
      affectedVerdicts.set(index, validateRosterRow(parsedRows[index]!, context, seen))
    }

    const verdicts: ImportRowVerdictSeed[] = parsedRows.map((row, index) => {
      const previous = updatedRows[index]

      if (previous?.errorCode && PARSE_LEVEL_ERROR_CODES.has(previous.errorCode)) {
        return {
          rowNumber: row.rowNumber,
          status: previous.status,
          errorCode: previous.errorCode,
          errorMessage: previous.errorMessage,
          entityId: previous.studentProfileId,
        }
      }

      const verdict = affectedVerdicts.get(index)

      if (verdict === undefined) {
        return {
          rowNumber: row.rowNumber,
          status: previous?.status ?? 'INVALID',
          errorCode: previous?.errorCode ?? null,
          errorMessage: previous?.errorMessage ?? null,
          entityId: previous?.studentProfileId ?? null,
        }
      }

      return {
        rowNumber: row.rowNumber,
        status: verdict.status,
        errorCode: verdict.errorCode,
        errorMessage: verdict.errorMessage,
        entityId: verdict.studentProfileId,
      }
    })

    await this.jobs.saveVerdicts(jobId, verdicts, version)

    await this.audit.record({
      actor: { type: 'USER', userId: actorUserId },
      action: 'graduation.batch.student.import_rows_edited',
      targetType: 'IMPORT_JOB',
      targetId: jobId,
      source: 'IMPORT',
      after: { batchId: job.batchId, editedRows: seeds.length },
    })

    const updated = await this.jobs.findById(jobId)
    const list = await this.jobs.listRows(jobId, {
      page: 1,
      pageSize: this.limits.maxPreviewRows,
    })

    return { job: toImportJobDto(updated ?? job), rows: list.list }
  }

  /** 确认导入：只接收 jobId，数据来自服务端保存的预览行 */
  async confirm(actorUserId: string, jobId: string): Promise<StudentImportConfirmResult> {
    const job = await this.requireJob(actorUserId, jobId)

    if (job.batchId === null) throw new BadRequestException('导入任务缺少批次信息')

    await this.batches.assertImportable(job.batchId)

    if (job.status !== 'PREVIEWED') {
      throw new ConflictException(
        job.status === 'SUCCEEDED' || job.status === 'IMPORTING'
          ? '该导入任务已确认，不能重复确认'
          : `导入任务当前状态 ${job.status} 不允许确认`,
      )
    }

    const allowedClassIds = await this.resolveAllowedClassIds(
      actorUserId,
      PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT,
    )

    const claimed = await this.jobs.claimForConfirm(jobId)

    if (!claimed) throw new ConflictException('该导入任务已被确认或正在导入')

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.importRow.findMany({
          where: { jobId, status: 'VALID' },
          orderBy: { rowNumber: 'asc' },
        })

        const parsedRows = rows.map(toParsedRow)
        const context = await this.buildValidationContext(
          job.batchId as string,
          parsedRows,
          allowedClassIds,
          tx,
        )
        const seen = new Set<string>()
        const profileIds: string[] = []

        for (const row of parsedRows) {
          const verdict = validateRosterRow(row, context, seen)

          if (verdict.status !== 'VALID' || verdict.studentProfileId === null) {
            throw new ConflictException(
              `第 ${row.rowNumber} 行数据在预览后发生变化（${verdict.errorMessage ?? verdict.status}），请重新上传预览`,
            )
          }

          profileIds.push(verdict.studentProfileId)
        }

        // 锁定学生档案行，防止并发写入同一学生的批次关系
        for (const profileId of profileIds) {
          await tx.$queryRaw`SELECT id FROM student_profiles WHERE id = ${profileId} FOR UPDATE`
        }

        if (profileIds.length > 0) {
          await tx.batchStudent.createMany({
            data: profileIds.map((studentProfileId) => ({
              batchId: job.batchId as string,
              studentProfileId,
              status: 'ACTIVE' as const,
              sourceImportJobId: jobId,
              createdById: actorUserId,
            })),
          })
        }

        await this.jobs.markSucceeded(
          jobId,
          { insertedRows: profileIds.length, skippedRows: job.existingRows },
          tx,
        )

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorUserId },
            action: 'graduation.batch.student.import',
            targetType: 'IMPORT_JOB',
            targetId: jobId,
            source: 'IMPORT',
            after: {
              batchId: job.batchId,
              insertedRows: profileIds.length,
              skippedRows: job.existingRows,
              invalidRows: job.invalidRows,
            },
          },
          tx,
        )

        return profileIds.length
      })

      const updated = await this.jobs.findById(jobId)
      const dto = updated === null ? toImportJobDto(job) : toImportJobDto(updated)

      // 导入完成后清理临时源文件，任务快照保留
      if (job.fileId !== null) await this.deleteSourceFile(job.fileId, actorUserId)

      return {
        jobId,
        status: dto.status,
        totalRows: dto.totalRows,
        insertedRows: result,
        skippedRows: dto.skippedRows,
        invalidRows: dto.invalidRows,
        completedAt: dto.completedAt,
      }
    } catch (error) {
      await this.jobs.markFailed(jobId, error instanceof Error ? error.message : '导入写入失败')

      if (job.fileId !== null) await this.deleteSourceFile(job.fileId, actorUserId)

      throw error
    }
  }

  async cancel(actorUserId: string, jobId: string): Promise<ImportJobDto> {
    const job = await this.requireJob(actorUserId, jobId)
    const cancelled = await this.jobs.markCancelled(jobId)

    if (cancelled === null) {
      throw new ConflictException(`导入任务当前状态 ${job.status} 不允许取消`)
    }

    if (job.fileId !== null) await this.deleteSourceFile(job.fileId, actorUserId)

    return toImportJobDto(cancelled)
  }

  async detail(actorUserId: string, jobId: string): Promise<ImportJobDto> {
    const job = await this.requireJob(actorUserId, jobId)

    return toImportJobDto(job)
  }

  async rows(
    actorUserId: string,
    jobId: string,
    query: { page: number; pageSize: number; status?: ImportRowStatus },
  ) {
    await this.requireJob(actorUserId, jobId)

    return this.jobs.listRows(jobId, query)
  }

  async listByBatch(
    actorUserId: string,
    batchId: string,
    query: { page: number; pageSize: number },
  ) {
    await this.batches.findById(batchId)

    const scope = await this.scopeService.resolve(
      actorUserId,
      PermissionCode.GRADUATION_BATCH_STUDENT_READ,
    )

    if (scope.kind === 'NONE') {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有可用的导入任务访问范围',
      })
    }

    // 与 requireJob 的访问控制保持一致：全校范围看全部，其余只看本人创建的任务
    const createdById = scope.kind === 'ALL' ? undefined : actorUserId

    return this.jobs.listByBatch(batchId, { ...query, createdById })
  }

  /** 错误报告：只包含无效行，导出带原始字段与错误说明的 xlsx */
  async errorReport(actorUserId: string, jobId: string): Promise<Buffer> {
    const job = await this.requireJob(actorUserId, jobId)
    const rows = await this.jobs.listRowsByStatus(jobId, 'INVALID')

    return buildImportErrorReportXlsx({
      job: { type: job.type, fileName: job.fileName },
      rows: rows.map((row) => {
        const dto = toImportRowDto(row)

        return {
          rowNumber: dto.rowNumber,
          data: dto.data,
          errorCode: dto.errorCode,
          errorMessage: dto.errorMessage,
        }
      }),
      columns: [
        { key: 'studentNo', header: '学号' },
        { key: 'realName', header: '姓名' },
        { key: 'departmentCode', header: '学院编码' },
        { key: 'majorCode', header: '专业编码' },
        { key: 'classCode', header: '班级编码' },
      ],
    })
  }

  private async requireJob(actorUserId: string, jobId: string): Promise<ImportJobModel> {
    const job = await this.jobs.findById(jobId)

    if (job === null) throw new NotFoundException('导入任务不存在')

    await this.assertJobAccess(actorUserId, job)

    return job
  }

  /**
   * 任务访问控制。
   *
   * 全校范围可以查看全部任务；院系/专业范围只能查看自己创建的任务，
   * 避免通过任务详情看到授权范围外的学号。
   */
  private async assertJobAccess(actorUserId: string, job: ImportJobModel): Promise<void> {
    const scope = await this.scopeService.resolve(
      actorUserId,
      PermissionCode.GRADUATION_BATCH_STUDENT_READ,
    )

    if (scope.kind === 'NONE') {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有可用的导入任务访问范围',
      })
    }

    if (scope.kind === 'ALL') return

    if (job.createdById !== actorUserId) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '只能查看本人创建的导入任务',
      })
    }
  }

  private async assertScopeNotNone(
    actorUserId: string,
    permissionCode: PermissionCode,
  ): Promise<void> {
    const scope = await this.scopeService.resolve(actorUserId, permissionCode)

    if (scope.kind === 'NONE') {
      throw new ForbiddenException({ code: 40300, data: null, message: '没有可用的组织范围' })
    }
  }

  /** null 表示全校范围；NONE 直接 403 */
  private async resolveAllowedClassIds(
    actorUserId: string,
    permissionCode: PermissionCode,
  ): Promise<Set<string> | null> {
    const scope = await this.scopeService.resolve(actorUserId, permissionCode)

    if (scope.kind === 'NONE') {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '没有可用的名单导入组织范围',
      })
    }

    return scope.kind === 'ALL' ? null : new Set(scope.orgUnitIds)
  }

  private async openUploadedFileStream(fileId: string, actorUserId: string): Promise<Readable> {
    const { result } = await this.files.openReadStream(fileId, {
      authorize: async (file) =>
        file.purpose === IMPORT_PURPOSE && file.uploadedById === actorUserId,
    })

    return result.stream
  }

  private async readUploadedFile(fileId: string, actorUserId: string): Promise<Buffer> {
    const { result } = await this.files.openReadStream(fileId, {
      // 业务授权：只允许读取本人上传的导入源文件
      authorize: async (file) =>
        file.purpose === IMPORT_PURPOSE && file.uploadedById === actorUserId,
    })

    return collectStream(result.stream, this.limits.maxFileSizeBytes)
  }

  private async deleteSourceFile(fileId: string, actorUserId: string): Promise<void> {
    try {
      await this.files.deleteFile(fileId, {
        actor: { type: 'USER', userId: actorUserId },
        referenceCheck: async () => false,
      })
    } catch (error) {
      // 清理失败不覆盖主流程结果；由临时文件到期清理与对账兜底
      this.logger.warn(
        `导入源文件清理失败 fileId=${fileId}`,
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  private async buildValidationContext(
    batchId: string,
    rows: ParsedRosterRow[],
    allowedClassIds: Set<string> | null,
    tx?: Prisma.TransactionClient,
  ): Promise<RosterValidationContext> {
    const client = tx ?? this.prisma
    const studentNos = [
      ...new Set(rows.map((row) => row.normalized.studentNo).filter((no) => no !== '')),
    ]

    const profiles =
      studentNos.length === 0
        ? []
        : await client.studentProfile.findMany({
            where: { studentNo: { in: studentNos } },
            include: {
              user: { select: { realName: true, status: true, deletedAt: true } },
              class: { include: { parent: { include: { parent: true } } } },
            },
          })

    const candidates = new Map<string, StudentCandidate>()

    for (const profile of profiles) {
      const classUnit = profile.class
      const major = classUnit?.parent ?? null
      const department = major?.parent ?? null

      candidates.set(profile.studentNo, {
        profileId: profile.id,
        studentNo: profile.studentNo,
        // 未注册账号的花名册档案也可以先参与批次，姓名取档案本身
        realName: profile.user?.realName ?? profile.name,
        accountUsable:
          profile.user === null ||
          (profile.user.status === 'ACTIVE' && profile.user.deletedAt === null),
        classId: classUnit?.id ?? null,
        classCode: classUnit?.code ?? null,
        majorCode: major?.code ?? null,
        departmentCode: department?.code ?? null,
      })
    }

    const profileIds = [...candidates.values()].map((candidate) => candidate.profileId)

    const inBatch =
      profileIds.length === 0
        ? []
        : await client.batchStudent.findMany({
            where: { batchId, studentProfileId: { in: profileIds } },
            select: { studentProfileId: true },
          })

    const otherEffectiveRows =
      profileIds.length === 0
        ? []
        : await client.batchStudent.findMany({
            where: {
              studentProfileId: { in: profileIds },
              batchId: { not: batchId },
              status: 'ACTIVE',
              batch: { status: { in: [...EFFECTIVE_BATCH_STATUSES] } },
            },
            select: { studentProfileId: true, batch: { select: { code: true } } },
          })

    const otherBatches = new Map<string, string>()

    for (const row of otherEffectiveRows) otherBatches.set(row.studentProfileId, row.batch.code)

    return {
      candidates,
      inBatchProfileIds: new Set(inBatch.map((row) => row.studentProfileId)),
      otherEffectiveBatchByProfileId: otherBatches,
      allowedClassIds,
    }
  }

  private async recordAudit(
    actorUserId: string,
    jobId: string,
    batchId: string,
    result: 'SUCCESS' | 'FAILURE',
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      actor: { type: 'USER', userId: actorUserId },
      action: 'graduation.batch.student.import_preview',
      targetType: 'IMPORT_JOB',
      targetId: jobId,
      source: 'IMPORT',
      result,
      after: { batchId, ...after },
    })
  }
}

function toParsedRow(row: {
  rowNumber: number
  sheetName: string | null
  rawData: unknown
  normalizedData: unknown
}): ParsedRosterRow {
  const normalized = (row.normalizedData ?? {}) as Record<string, unknown>
  const raw = (row.rawData ?? {}) as Record<string, unknown>

  return {
    rowNumber: row.rowNumber,
    sheetName: row.sheetName,
    raw: Object.fromEntries(
      Object.entries(raw).map(([key, value]) => [key, typeof value === 'string' ? value : '']),
    ),
    normalized: {
      studentNo: typeof normalized['studentNo'] === 'string' ? normalized['studentNo'] : '',
      realName: typeof normalized['realName'] === 'string' ? normalized['realName'] : null,
      departmentCode:
        typeof normalized['departmentCode'] === 'string' ? normalized['departmentCode'] : null,
      majorCode: typeof normalized['majorCode'] === 'string' ? normalized['majorCode'] : null,
      classCode: typeof normalized['classCode'] === 'string' ? normalized['classCode'] : null,
    },
    parseError: null,
  }
}

async function collectStream(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0

  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length

    if (total > maxBytes) {
      stream.destroy()
      throw new BadRequestException(`文件大小超过上限 ${maxBytes} 字节`)
    }

    chunks.push(buffer)
  }

  return Buffer.concat(chunks)
}
