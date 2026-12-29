import { Readable } from 'node:stream'

import { PermissionCode } from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common'

import type { ImportType } from '../../../generated/prisma/client.js'
import type { ImportJobModel } from '../../../generated/prisma/models.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { FilesService } from '../files/files.service.js'
import { MenuCacheInvalidatorService } from '../menus/menu-cache-invalidator.service.js'
import {
  organizationForbidden,
  OrganizationScopeService,
} from '../rbac/authorization/organization-scope.service.js'
import { parseGenericSpreadsheet } from './generic-parser.js'
import { buildGenericTemplateCsv, buildGenericTemplateXlsx } from './generic-template.js'
import { buildImportErrorReportXlsx } from './import-error-report.js'
import type { ImportHandler, ImportRowVerdict } from './import-handler.js'
import {
  ImportJobService,
  type ImportRowSeed,
  type ImportRowVerdictSeed,
} from './import-job.service.js'
import { toImportJobDto, toImportRowDto } from './import-job.types.js'
import {
  applyImportRowEdits,
  PARSE_LEVEL_ERROR_CODES,
  type ImportRowEdit,
} from './import-row-edits.js'
import { loadRosterImportLimits, ROSTER_IMPORT_ERROR } from './import.constants.js'
import { parseGenericSpreadsheetStream } from './streaming-parser.js'

export interface PreviewImportInput {
  type: ImportType
  actorUserId: string
  batchId: string | null
  /** 非批次导入的目标组织节点；学校管理员可传学校根，院系管理员只能传本院 */
  organizationUnitId?: string | null
  /** 已存在行按表格覆盖更新（仅教职工导入支持） */
  overwriteExisting?: boolean
  fileName: string
  mimeType: string
  buffer: Buffer
}

export interface ConfirmImportInput {
  jobId: string
  actorUserId: string
  overwriteExisting?: boolean
}

export interface EditImportRowsInput {
  jobId: string
  actorUserId: string
  edits: ImportRowEdit[]
  version: number
  overwriteExisting?: boolean
}

/**
 * 统一导入中心。
 *
 * 入口、解析、预览、确认、错误报告与审计共用同一套基础设施；
 * 具体字段、校验与写入逻辑由 ImportHandler 提供，并必须走对应业务 Service。
 */
@Injectable()
export class ImportCenterService {
  private readonly handlers = new Map<ImportType, ImportHandler>()
  private readonly limits = loadRosterImportLimits(process.env)

  /** 各导入类型的读取权限：决定谁有资格查看该类型的导入记录 */
  private static readonly READ_PERMISSION_BY_TYPE: Partial<Record<ImportType, string>> = {
    ORGANIZATION_UNIT: PermissionCode.ORGANIZATION_READ,
    PERSONNEL_ROSTER: PermissionCode.PERSONNEL_PROFILE_READ,
    STUDENT_ROSTER: PermissionCode.STUDENT_PROFILE_READ,
    SUPERVISION_ASSIGNMENT: PermissionCode.SUPERVISION_READ,
    COUNSELOR_CLASS_ASSIGNMENT: PermissionCode.COUNSELOR_READ,
    ROLE_ASSIGNMENT: PermissionCode.ROLE_ASSIGNMENT_READ,
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: ImportJobService,
    private readonly audit: AuditService,
    private readonly scopeService: OrganizationScopeService,
    private readonly files: FilesService,
    private readonly menuCacheInvalidator: MenuCacheInvalidatorService,
    @Inject('IMPORT_HANDLERS') handlers: ImportHandler[],
  ) {
    for (const handler of handlers) this.handlers.set(handler.type, handler)
  }

  handlerFor(type: ImportType): ImportHandler {
    const handler = this.handlers.get(type)

    if (!handler) throw new BadRequestException(`不支持的导入类型：${type}`)

    return handler
  }

  async template(type: ImportType, format: 'xlsx' | 'csv') {
    const handler = this.handlerFor(type)

    return format === 'csv'
      ? buildGenericTemplateCsv(handler.columns)
      : buildGenericTemplateXlsx(handler.columns, handler.type, handler.guideLines)
  }

  private assertFileLimits(buffer: Buffer, fileName: string) {
    if (!/\.(xlsx|csv)$/i.test(fileName)) {
      throw new BadRequestException('仅支持 xlsx 或 csv 文件')
    }

    if (buffer.byteLength > this.limits.maxFileSizeBytes) {
      throw new BadRequestException('文件超过大小上限')
    }
  }

  async preview(input: PreviewImportInput) {
    const handler = this.handlerFor(input.type)

    this.assertFileLimits(input.buffer, input.fileName)

    if (handler.requiresBatch && !input.batchId) {
      throw new BadRequestException('该导入类型必须指定毕业批次')
    }

    const permissionByType: Partial<Record<ImportType, string>> = {
      ORGANIZATION_UNIT: PermissionCode.ORGANIZATION_CREATE,
      PERSONNEL_ROSTER: PermissionCode.PERSONNEL_PROFILE_CREATE,
      STUDENT_ROSTER: PermissionCode.STUDENT_PROFILE_CREATE,
      COUNSELOR_CLASS_ASSIGNMENT: PermissionCode.COUNSELOR_ASSIGN,
      ROLE_ASSIGNMENT: PermissionCode.ROLE_ASSIGNMENT_ASSIGN,
    }
    const permission =
      permissionByType[input.type] ??
      (handler.requiresBatch
        ? PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT
        : PermissionCode.USER_CREATE)

    await this.scopeService.assertOrgUnitAccess(
      input.actorUserId,
      permission,
      input.batchId ?? input.organizationUnitId ?? (await this.getSchoolRootId()),
    )

    /*
     * 先把原始文件真实写入当前默认存储（本地磁盘 / 七牛云）。
     * 写盘失败直接终止导入，绝不创建「解析成功但云端没有文件」的假成功任务。
     */
    let sourceFile

    try {
      sourceFile = await this.files.uploadImportSource({
        actorUserId: input.actorUserId,
        originalName: input.fileName,
        buffer: input.buffer,
      })
    } catch (error) {
      throw new InternalServerErrorException({
        code: 50000,
        data: null,
        message: `导入源文件写入存储失败，导入已终止：${error instanceof Error ? error.message : '未知错误'}`,
      })
    }

    const parsed = input.fileName.toLowerCase().endsWith('.csv')
      ? await parseGenericSpreadsheetStream(
          Readable.from(input.buffer),
          input.fileName,
          handler.columns,
          this.limits,
        )
      : await parseGenericSpreadsheet(input.buffer, input.fileName, handler.columns, this.limits)

    const verdicts =
      parsed.issues.length > 0
        ? parsed.rows.map(() => this.invalidIssue())
        : await handler.validatePreview(parsed.rows, {
            actorUserId: input.actorUserId,
            batchId: input.batchId,
            overwriteExisting: input.overwriteExisting,
          })

    const seeds: ImportRowSeed[] = parsed.rows.map((row, index) => ({
      rowNumber: row.rowNumber,
      sheetName: row.sheetName,
      raw: row.raw,
      normalized: row.normalized,
      status: verdicts[index]?.status ?? 'INVALID',
      errorCode: verdicts[index]?.errorCode ?? null,
      errorMessage: verdicts[index]?.errorMessage ?? null,
      studentProfileId: verdicts[index]?.entityId ?? null,
    }))

    const job = await this.jobs.createWithRows(
      {
        type: input.type,
        batchId: input.batchId,
        fileId: sourceFile.id,
        fileName: input.fileName,
        fileSizeBytes: BigInt(input.buffer.byteLength),
        fileSha256: sourceFile.sha256,
        provider: sourceFile.provider,
        createdById: input.actorUserId,
        status: parsed.issues.length > 0 ? 'FAILED' : 'PREVIEWED',
        sheetNames: parsed.sheetNames,
        parseErrors: parsed.issues,
        errorMessage: parsed.issues[0]?.message ?? null,
      },
      seeds,
    )

    await this.audit.record({
      actor: { type: 'USER', userId: input.actorUserId },
      action: 'import.center.preview',
      targetType: 'IMPORT_JOB',
      targetId: job.id,
      // 导入任务不属于单一组织节点；批次信息放入 after，不冒充组织范围
      after: {
        type: input.type,
        batchId: input.batchId,
        totalRows: job.totalRows,
        validRows: job.validRows,
      },
    })

    return {
      job: toImportJobDto(job),
      rows: await this.jobs.listRows(job.id, { page: 1, pageSize: this.limits.maxPreviewRows }),
    }
  }

  private invalidIssue(): ImportRowVerdict {
    return {
      status: 'INVALID',
      errorCode: ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID,
      errorMessage: '文件解析失败',
      entityId: null,
    }
  }

  private toGenericRows(rows: Awaited<ReturnType<ImportJobService['listAllRows']>>) {
    return rows.map((row) => ({
      rowNumber: row.rowNumber,
      sheetName: row.sheetName,
      raw: (row.rawData ?? {}) as Record<string, string>,
      normalized: (row.normalizedData ?? {}) as Record<string, unknown>,
      parseError: null,
    }))
  }

  /**
   * 按 handler 当前规则重算结论并回写任务计数。
   *
   * 编辑场景只重算改动行及与其共享去重键的行，其余行沿用预览结论；
   * 确认场景仍整批重算，保证最终写入以最新数据为准。
   */
  private async revalidateRows(
    jobId: string,
    batchId: string | null,
    actorUserId: string,
    rows: Awaited<ReturnType<ImportJobService['listAllRows']>>,
    handler: ImportHandler,
    changedRowNumbers?: Set<number>,
    expectedVersion?: number,
    overwriteExisting?: boolean,
  ): Promise<void> {
    const genericRows = this.toGenericRows(rows)
    let verdicts: ImportRowVerdict[]

    const canIncrementallyRevalidate =
      changedRowNumbers !== undefined &&
      changedRowNumbers.size > 0 &&
      handler.dedupeKey !== undefined

    if (canIncrementallyRevalidate) {
      const dedupeKey = (row: Parameters<NonNullable<ImportHandler['dedupeKey']>>[0]) =>
        handler.dedupeKey!(row)
      const changedKeys = new Set<string>()

      for (const row of genericRows) {
        if (!changedRowNumbers.has(row.rowNumber)) continue
        const key = dedupeKey(row)
        if (key !== null) changedKeys.add(key)
      }

      const affectedIndices = genericRows.flatMap((row, index) => {
        const key = dedupeKey(row)
        const affected =
          changedRowNumbers.has(row.rowNumber) || (key !== null && changedKeys.has(key))

        return affected ? [index] : []
      })
      const affectedVerdicts = await handler.validatePreview(
        affectedIndices.map((index) => genericRows[index]!),
        { actorUserId, batchId, overwriteExisting },
      )

      verdicts = genericRows.map((row, index) => {
        const affectedPosition = affectedIndices.indexOf(index)

        if (affectedPosition >= 0) {
          return (
            affectedVerdicts[affectedPosition] ?? {
              status: 'INVALID',
              errorCode: 'VALIDATION_FAILED',
              errorMessage: '行校验失败',
              entityId: null,
            }
          )
        }

        const previous = rows[index]!

        return {
          status: previous.status,
          errorCode: previous.errorCode,
          errorMessage: previous.errorMessage,
          entityId: previous.studentProfileId,
        }
      })
    } else {
      verdicts = await handler.validatePreview(genericRows, {
        actorUserId,
        batchId,
        overwriteExisting,
      })
    }

    const seeds: ImportRowVerdictSeed[] = genericRows.map((row, index) => {
      const previous = rows[index]
      const next = verdicts[index]

      // 解析期错误无法靠单元格编辑修复，沿用原结论
      if (previous?.errorCode && PARSE_LEVEL_ERROR_CODES.has(previous.errorCode)) {
        return {
          rowNumber: row.rowNumber,
          status: previous.status,
          errorCode: previous.errorCode,
          errorMessage: previous.errorMessage,
          entityId: previous.studentProfileId,
        }
      }

      return {
        rowNumber: row.rowNumber,
        status: next?.status ?? 'INVALID',
        errorCode: next?.errorCode ?? null,
        errorMessage: next?.errorMessage ?? null,
        entityId: next?.entityId ?? null,
      }
    })

    await this.jobs.saveVerdicts(jobId, seeds, expectedVersion)
  }

  /** 保存预览阶段的单元格改动，并整批重跑校验（含文件内去重） */
  async editRows(input: EditImportRowsInput) {
    const job = await this.requireJob(input.actorUserId, input.jobId)

    if (job.status !== 'PREVIEWED') {
      throw new BadRequestException('只有已预览的任务可以编辑')
    }
    if (job.version !== input.version) {
      throw new ConflictException('导入任务已被其他操作更新，请刷新后重试')
    }

    const handler = this.handlerFor(job.type)
    const rows = await this.jobs.listAllRows(job.id)
    const seeds = applyImportRowEdits(rows, input.edits, {
      allowedKeys: handler.columns.map((column) => column.key),
      headerByKey: Object.fromEntries(handler.columns.map((column) => [column.key, column.header])),
    })

    await this.jobs.saveRowEdits(job.id, seeds)

    const updatedRows = seeds.length > 0 ? await this.jobs.listAllRows(job.id) : rows
    const changedRowNumbers = new Set(seeds.map((seed) => seed.rowNumber))

    await this.revalidateRows(
      job.id,
      job.batchId,
      input.actorUserId,
      updatedRows,
      handler,
      changedRowNumbers,
      input.version,
      input.overwriteExisting,
    )

    await this.audit.record({
      actor: { type: 'USER', userId: input.actorUserId },
      action: 'import.center.rows_edited',
      targetType: 'IMPORT_JOB',
      targetId: job.id,
      after: { type: job.type, editedRows: seeds.length },
    })

    return {
      job: await this.jobs.findDetail(job.id),
      rows: await this.jobs.listRows(job.id, { page: 1, pageSize: this.limits.maxPreviewRows }),
    }
  }

  private async getSchoolRootId(): Promise<string> {
    const school = await this.prisma.organizationUnit.findFirst({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    if (!school) throw new BadRequestException('系统尚未初始化学校根组织')

    return school.id
  }

  async confirm(input: ConfirmImportInput) {
    const job = await this.requireJob(input.actorUserId, input.jobId)

    if (job.status !== 'PREVIEWED') {
      throw new BadRequestException('只有已预览的任务可以确认')
    }

    const handler = this.handlerFor(job.type)

    // 确认前按当前数据整批重跑业务逻辑（含文件内去重），不信任预览时的旧结论
    const previewRows = await this.jobs.listAllRows(job.id)
    await this.revalidateRows(
      job.id,
      job.batchId,
      input.actorUserId,
      previewRows,
      handler,
      undefined,
      undefined,
      input.overwriteExisting,
    )

    if (!(await this.jobs.claimForConfirm(job.id))) {
      throw new BadRequestException('该任务正在处理或已被确认')
    }

    try {
      const rows = await this.jobs.listAllRows(job.id)
      const genericRows = rows.map((row) => ({
        rowNumber: row.rowNumber,
        sheetName: row.sheetName,
        raw: (row.rawData ?? {}) as Record<string, string>,
        normalized: (row.normalizedData ?? {}) as Record<string, unknown>,
        parseError: null,
      }))
      const verdicts: ImportRowVerdict[] = rows.map((row) => ({
        status: row.status,
        errorCode: row.errorCode,
        errorMessage: row.errorMessage,
        entityId: row.studentProfileId,
      }))

      // 大批量导入（如 1200+ 学生）逐行写入会超过 Prisma 默认 5s 事务超时
      const result = await this.prisma.$transaction(
        async (tx) =>
          handler.confirm(
            genericRows,
            verdicts,
            {
              actorUserId: input.actorUserId,
              batchId: job.batchId,
              jobId: job.id,
              overwriteExisting: input.overwriteExisting,
            },
            tx,
          ),
        { maxWait: 10_000, timeout: 120_000 },
      )

      // 教职工表会按岗位写入 UserRole，角色授权表也会写 UserRole：
      // 事务提交后统一提升菜单 generation，避免旧菜单缓存继续生效。
      if (job.type === 'PERSONNEL_ROSTER' || job.type === 'ROLE_ASSIGNMENT') {
        await this.menuCacheInvalidator.invalidate(`import.center.confirm:${job.type}`)
      }

      await this.jobs.markSucceeded(job.id, result)

      await this.audit.record({
        actor: { type: 'USER', userId: input.actorUserId },
        action: 'import.center.confirm',
        targetType: 'IMPORT_JOB',
        targetId: job.id,
        // 导入任务不属于单一组织节点；批次信息放入 after，不冒充组织范围
        after: { type: job.type, batchId: job.batchId, ...result },
      })

      return { job: await this.jobs.findDetail(job.id), ...result }
    } catch (error) {
      await this.jobs.markFailed(job.id, error instanceof Error ? error.message : '导入确认失败')
      throw error
    }
  }

  /** 按业务类型分页列出导入历史，按读取权限裁剪可见范围 */
  async listJobs(actorUserId: string, type: ImportType, query: { page: number; pageSize: number }) {
    const permission =
      ImportCenterService.READ_PERMISSION_BY_TYPE[type] ?? PermissionCode.USER_CREATE
    const scope = await this.scopeService.resolve(actorUserId, permission)

    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的导入记录访问范围')

    // 全校范围可看全部；其余范围只能看到本人创建的记录，避免越权浏览他人导入的学号等数据
    const createdById = scope.kind === 'ALL' ? undefined : actorUserId

    return this.jobs.listJobs({ type, createdById, ...query })
  }

  /**
   * 取任务并校验当前用户是否有权访问。
   *
   * 与批次名单导入的 requireJob 保持一致：
   * 全校范围可访问全部任务；其余范围只能访问本人创建的任务。
   */
  private async requireJob(actorUserId: string, jobId: string): Promise<ImportJobModel> {
    const job = await this.jobs.findById(jobId)

    if (!job) throw new NotFoundException('导入任务不存在')

    const permission =
      ImportCenterService.READ_PERMISSION_BY_TYPE[job.type] ?? PermissionCode.USER_CREATE
    const scope = await this.scopeService.resolve(actorUserId, permission)

    if (scope.kind === 'NONE') throw organizationForbidden('没有可用的导入记录访问范围')
    if (scope.kind !== 'ALL' && job.createdById !== actorUserId) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '只能查看本人创建的导入任务',
      })
    }

    return job
  }

  async detail(actorUserId: string, jobId: string) {
    await this.requireJob(actorUserId, jobId)

    return this.jobs.findDetail(jobId)
  }

  async rows(
    actorUserId: string,
    jobId: string,
    query: { page: number; pageSize: number; status?: 'VALID' | 'EXISTING' | 'INVALID' },
  ) {
    await this.requireJob(actorUserId, jobId)

    return this.jobs.listRows(jobId, query)
  }

  async cancel(jobId: string, actorUserId: string) {
    await this.requireJob(actorUserId, jobId)

    const cancelled = await this.jobs.markCancelled(jobId)

    if (!cancelled) throw new BadRequestException('该任务无法取消')

    await this.audit.record({
      actor: { type: 'USER', userId: actorUserId },
      action: 'import.center.cancel',
      targetType: 'IMPORT_JOB',
      targetId: jobId,
      result: 'SUCCESS',
    })

    const detail = await this.jobs.findDetail(jobId)

    if (!detail) throw new NotFoundException('导入任务不存在')

    return detail
  }

  /**
   * 删除本人创建的导入记录，并附带删除源文件。
   *
   * - 权限只看 uploadedBy / createdById 是否与操作者一致，全校范围也不能删他人的记录；
   * - 文件删除走 FilesService.deleteFile，按 FileObject.provider 适配本地磁盘与七牛云；
   * - 先删物理对象再删任务：物理删除失败时保留任务，避免出现「记录已删但文件残留」。
   */
  async deleteJob(actorUserId: string, jobId: string): Promise<{ id: string }> {
    const job = await this.jobs.findById(jobId)

    if (!job) throw new NotFoundException('导入任务不存在')

    if (job.createdById !== actorUserId) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: '只能删除本人创建的导入记录',
      })
    }

    if (job.status === 'IMPORTING') {
      throw new BadRequestException('导入进行中的任务不能删除')
    }

    if (job.fileId !== null) {
      try {
        await this.files.deleteFile(job.fileId, {
          actor: { type: 'USER', userId: actorUserId },
          // 多个任务复用同一源文件时保留文件；正常情况一个任务对应一个文件
          referenceCheck: async (file) =>
            (await this.prisma.importJob.count({ where: { fileId: file.id } })) > 1,
        })
      } catch (error) {
        throw new BadRequestException(
          `源文件删除失败，导入记录未删除：${error instanceof Error ? error.message : '未知错误'}`,
        )
      }
    }

    await this.prisma.importJob.delete({ where: { id: jobId } })

    await this.audit.record({
      actor: { type: 'USER', userId: actorUserId },
      action: 'import.center.delete',
      targetType: 'IMPORT_JOB',
      targetId: jobId,
      result: 'SUCCESS',
      before: {
        type: job.type,
        fileName: job.fileName,
        fileId: job.fileId,
        provider: job.provider,
      },
    })

    return { id: jobId }
  }

  /** 详情预览用：返回该任务全部异常行，不受分页限制 */
  async invalidRows(actorUserId: string, jobId: string) {
    await this.requireJob(actorUserId, jobId)

    const rows = await this.jobs.listRowsByStatus(jobId, 'INVALID')

    return rows.map(toImportRowDto)
  }

  async errorReport(actorUserId: string, jobId: string): Promise<Buffer> {
    const job = await this.requireJob(actorUserId, jobId)

    const rows = await this.jobs.listRowsByStatus(jobId, 'INVALID')
    const handler = this.handlerFor(job.type)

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
      columns: handler.columns.map((column) => ({ key: column.key, header: column.header })),
    })
  }

  /**
   * 取回导入原始文件。
   *
   * requireJob 已完成范围授权，FilesService 只负责按 FileObject.provider
   * 选择真实存储位置读取，默认 Provider 改变后仍能从原位置取回。
   */
  async sourceFile(actorUserId: string, jobId: string) {
    const job = await this.requireJob(actorUserId, jobId)

    if (job.fileId === null) {
      throw new NotFoundException('该导入记录没有可下载的原始文件')
    }

    return this.files.openReadStream(job.fileId, {
      authorize: () => true,
    })
  }
}
