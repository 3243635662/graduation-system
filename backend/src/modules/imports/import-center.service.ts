import { PermissionCode } from '@graduation/shared'
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common'

import type { ImportType } from '../../../generated/prisma/client.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { parseGenericSpreadsheet } from './generic-parser.js'
import { buildGenericTemplateCsv, buildGenericTemplateXlsx } from './generic-template.js'
import type { ImportHandler, ImportRowVerdict } from './import-handler.js'
import {
  ImportJobService,
  type ImportRowSeed,
  type ImportRowVerdictSeed,
} from './import-job.service.js'
import { toImportJobDto } from './import-job.types.js'
import {
  applyImportRowEdits,
  PARSE_LEVEL_ERROR_CODES,
  type ImportRowEdit,
} from './import-row-edits.js'
import { loadRosterImportLimits, ROSTER_IMPORT_ERROR } from './import.constants.js'

export interface PreviewImportInput {
  type: ImportType
  actorUserId: string
  batchId: string | null
  /** 非批次导入的目标组织节点；学校管理员可传学校根，院系管理员只能传本院 */
  organizationUnitId?: string | null
  fileName: string
  mimeType: string
  buffer: Buffer
}

export interface ConfirmImportInput {
  jobId: string
  actorUserId: string
}

export interface EditImportRowsInput {
  jobId: string
  actorUserId: string
  edits: ImportRowEdit[]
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

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: ImportJobService,
    private readonly audit: AuditService,
    private readonly scopeService: OrganizationScopeService,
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

    const parsed = await parseGenericSpreadsheet(
      input.buffer,
      input.fileName,
      handler.columns,
      this.limits,
    )

    const verdicts =
      parsed.issues.length > 0
        ? parsed.rows.map(() => this.invalidIssue())
        : await handler.validatePreview(parsed.rows, {
            actorUserId: input.actorUserId,
            batchId: input.batchId,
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
        fileId: null,
        fileName: input.fileName,
        fileSizeBytes: BigInt(input.buffer.byteLength),
        fileSha256: null,
        provider: 'LOCAL',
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
      scopeOrgUnitId: input.batchId,
      after: { type: input.type, totalRows: job.totalRows, validRows: job.validRows },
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

  /** 按 handler 当前规则整批重算结论并回写任务计数 */
  private async revalidateRows(
    jobId: string,
    batchId: string | null,
    actorUserId: string,
    rows: Awaited<ReturnType<ImportJobService['listAllRows']>>,
    handler: ImportHandler,
  ): Promise<void> {
    const genericRows = this.toGenericRows(rows)
    const verdicts = await handler.validatePreview(genericRows, { actorUserId, batchId })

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

    await this.jobs.saveVerdicts(jobId, seeds)
  }

  /** 保存预览阶段的单元格改动，并整批重跑校验（含文件内去重） */
  async editRows(input: EditImportRowsInput) {
    const job = await this.jobs.findById(input.jobId)

    if (!job) throw new NotFoundException('导入任务不存在')
    if (job.status !== 'PREVIEWED') {
      throw new BadRequestException('只有已预览的任务可以编辑')
    }

    const handler = this.handlerFor(job.type)
    const rows = await this.jobs.listAllRows(job.id)
    const seeds = applyImportRowEdits(rows, input.edits, {
      allowedKeys: handler.columns.map((column) => column.key),
      headerByKey: Object.fromEntries(handler.columns.map((column) => [column.key, column.header])),
    })

    await this.jobs.saveRowEdits(job.id, seeds)

    const updatedRows = seeds.length > 0 ? await this.jobs.listAllRows(job.id) : rows
    await this.revalidateRows(job.id, job.batchId, input.actorUserId, updatedRows, handler)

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
    const job = await this.jobs.findById(input.jobId)

    if (!job) throw new NotFoundException('导入任务不存在')
    if (job.status !== 'PREVIEWED') {
      throw new BadRequestException('只有已预览的任务可以确认')
    }

    const handler = this.handlerFor(job.type)

    // 确认前按当前数据整批重跑业务逻辑（含文件内去重），不信任预览时的旧结论
    const previewRows = await this.jobs.listAllRows(job.id)
    await this.revalidateRows(job.id, job.batchId, input.actorUserId, previewRows, handler)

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

      const result = await this.prisma.$transaction(async (tx) =>
        handler.confirm(
          genericRows,
          verdicts,
          {
            actorUserId: input.actorUserId,
            batchId: job.batchId,
            jobId: job.id,
          },
          tx,
        ),
      )

      await this.jobs.markSucceeded(job.id, result)

      await this.audit.record({
        actor: { type: 'USER', userId: input.actorUserId },
        action: 'import.center.confirm',
        targetType: 'IMPORT_JOB',
        targetId: job.id,
        scopeOrgUnitId: job.batchId,
        after: { type: job.type, ...result },
      })

      return { job: await this.jobs.findDetail(job.id), ...result }
    } catch (error) {
      await this.jobs.markFailed(job.id, error instanceof Error ? error.message : '导入确认失败')
      throw error
    }
  }

  detail(jobId: string) {
    return this.jobs.findDetail(jobId)
  }

  rows(
    jobId: string,
    query: { page: number; pageSize: number; status?: 'VALID' | 'EXISTING' | 'INVALID' },
  ) {
    return this.jobs.listRows(jobId, query)
  }

  async cancel(jobId: string, actorUserId: string) {
    const cancelled = await this.jobs.markCancelled(jobId)

    if (!cancelled) throw new BadRequestException('该任务无法取消')

    await this.audit.record({
      actor: { type: 'USER', userId: actorUserId },
      action: 'import.center.cancel',
      targetType: 'IMPORT_JOB',
      targetId: jobId,
      result: 'SUCCESS',
    })

    return this.jobs.findDetail(jobId)
  }

  async errorReport(jobId: string) {
    const rows = await this.jobs.listRowsByStatus(jobId, 'INVALID')

    const lines = ['行号,错误码,错误说明']

    for (const row of rows) {
      lines.push(
        [
          row.rowNumber,
          row.errorCode ?? '',
          `"${(row.errorMessage ?? '').replace(/"/g, '""')}"`,
        ].join(','),
      )
    }

    return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join('\r\n'), 'utf8')])
  }
}
