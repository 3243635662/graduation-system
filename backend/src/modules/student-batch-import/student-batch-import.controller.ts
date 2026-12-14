import { PermissionCode } from '@graduation/shared'
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { z } from 'zod'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { getClientIp } from '../auth/utils/client-ip.util.js'
import {
  FileAccessDeniedError,
  FileNotAvailableError,
  FileNotFoundError,
  FilePurposeNotAllowedError,
  FileTooLargeError,
  FileTypeNotAllowedError,
  FileUploadAbortedError,
  FileUploadFailedError,
  FileUploadTimeoutError,
} from '../files/file.errors.js'
import { buildRosterTemplateCsv, buildRosterTemplateXlsx } from '../imports/roster-template.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  importJobListQuerySchema,
  importRowListQuerySchema,
  rosterTemplateQuerySchema,
  type ImportJobListQuery,
  type ImportRowListQuery,
  type RosterTemplateQuery,
} from './student-batch-import.schema.js'
import { StudentBatchImportService } from './student-batch-import.service.js'

const batchIdParamSchema = z.object({ batchId: z.uuid() })
type BatchIdParam = z.infer<typeof batchIdParamSchema>

/**
 * 批次下的学生名单导入入口。
 *
 * 每个接口都做后端鉴权：上传、预览、模板下载、历史查询均要求对应权限，
 * 数据范围由服务层按组织子树裁剪。
 */
@ApiTags('批次学生名单导入')
@ApiBearerAuth('access-token')
@Controller('graduation-batches/:batchId/student-imports')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class BatchStudentImportController {
  constructor(private readonly service: StudentBatchImportService) {}

  @Get('template')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT)
  @ApiOperation({ summary: '下载学生名单导入模板（xlsx / csv）' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有导入批次学生名单的权限' })
  async template(
    @Param({ schema: batchIdParamSchema }) _params: BatchIdParam,
    @Query({ schema: rosterTemplateQuerySchema }) query: RosterTemplateQuery,
    @Res() response: Response,
  ): Promise<void> {
    const isCsv = query.format === 'csv'
    const body = isCsv ? buildRosterTemplateCsv() : await buildRosterTemplateXlsx()
    const fileName = isCsv ? '学生名单导入模板.csv' : '学生名单导入模板.xlsx'

    response.setHeader(
      'Content-Type',
      isCsv
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="roster-template.${query.format}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    )
    response.setHeader('Content-Length', String(body.length))
    response.end(body)
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary', description: '.xlsx 或 .csv，最大 5MB' },
      },
    },
  })
  @ApiOperation({
    summary: '上传名单文件并生成预览',
    description:
      '服务端解析、逐行校验并保存预览数据；确认接口只接收 jobId，不接受前端重新提交的数据。',
  })
  @ApiSuccessResponse({ description: '预览生成成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 400, code: 40001, message: '文件格式或内容非法' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有导入权限或超出授权组织范围' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '批次当前状态不允许导入' })
  @ApiErrorResponse({ status: 413, code: 41300, message: '文件大小超过限制' })
  @ApiErrorResponse({ status: 415, code: 41500, message: '文件类型不在允许范围内' })
  async preview(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: batchIdParamSchema }) params: BatchIdParam,
    @Req() req: Request,
  ) {
    try {
      return await this.service.preview({
        actorUserId: authUser.userId,
        batchId: params.batchId,
        req,
        ipAddress: getClientIp(req),
        userAgent: req.headers['user-agent'] ?? null,
      })
    } catch (error) {
      return toHttpError(error)
    }
  }

  @Get()
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_READ)
  @ApiOperation({ summary: '查询该批次的导入历史' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async list(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: batchIdParamSchema }) params: BatchIdParam,
    @PaginatedQuery(importJobListQuerySchema) query: ImportJobListQuery,
  ) {
    return this.service.listByBatch(authUser.userId, params.batchId, query)
  }
}

const jobIdParamSchema = z.object({ jobId: z.uuid() })
type JobIdParam = z.infer<typeof jobIdParamSchema>

const editRowsBodySchema = z.object({
  version: z.number().int().nonnegative(),
  edits: z
    .array(
      z.object({
        rowNumber: z.number().int().min(2),
        values: z.record(z.string(), z.string()),
      }),
    )
    .max(1000)
    .default([]),
})

/** 导入任务详情、确认、取消与错误报告 */
@ApiTags('批次学生名单导入')
@ApiBearerAuth('access-token')
@Controller('student-batch-imports')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class StudentBatchImportJobController {
  constructor(private readonly service: StudentBatchImportService) {}

  @Get(':jobId')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_READ)
  @ApiOperation({ summary: '导入任务详情（文件快照、Provider、统计与解析错误）' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '导入任务不存在' })
  async detail(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: JobIdParam,
  ) {
    return this.service.detail(authUser.userId, params.jobId)
  }

  @Get(':jobId/rows')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_READ)
  @ApiOperation({ summary: '分页查询导入行记录（含物理行号与错误原因）' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async rows(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: JobIdParam,
    @PaginatedQuery(importRowListQuerySchema) query: ImportRowListQuery,
  ) {
    return this.service.rows(authUser.userId, params.jobId, query)
  }

  @Patch(':jobId/rows')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT)
  @ApiOperation({ summary: '保存预览行的单元格改动并整批重校验' })
  async editRows(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: JobIdParam,
    @Body({ schema: editRowsBodySchema }) body: z.infer<typeof editRowsBodySchema>,
  ) {
    return this.service.editRows(authUser.userId, params.jobId, body.edits, body.version)
  }

  @Post(':jobId/confirm')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT)
  @ApiOperation({
    summary: '确认导入',
    description: '只接收 jobId；写入在单事务内完成，任何有效行失败整体回滚。',
  })
  @ApiSuccessResponse({ description: '导入成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有导入权限' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '任务状态不允许确认或数据已过期' })
  async confirm(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: JobIdParam,
  ) {
    return this.service.confirm(authUser.userId, params.jobId)
  }

  @Post(':jobId/cancel')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT)
  @ApiOperation({ summary: '取消导入任务并清理临时源文件' })
  @ApiSuccessResponse({ description: '取消成功', dataSchema: { type: 'object' } })
  async cancel(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: JobIdParam,
  ) {
    return this.service.cancel(authUser.userId, params.jobId)
  }

  @Get(':jobId/error-report')
  @RequirePermissions(PermissionCode.GRADUATION_BATCH_STUDENT_READ)
  @ApiOperation({ summary: '下载错误报告（CSV，仅包含无效行）' })
  async errorReport(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: JobIdParam,
    @Res() response: Response,
  ): Promise<void> {
    const body = await this.service.errorReport(authUser.userId, params.jobId)
    const fileName = `导入错误报告-${params.jobId}.xlsx`

    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="import-error-report.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    )
    response.setHeader('Content-Length', String(body.length))
    response.end(body)
  }
}

/** 与 FilesController 保持一致的错误映射 */
function toHttpError(error: unknown): never {
  if (error instanceof FileTooLargeError) {
    throw new PayloadTooLargeException({ code: 41300, data: null, message: error.message })
  }

  if (error instanceof FileTypeNotAllowedError) {
    throw new UnsupportedMediaTypeException({ code: 41500, data: null, message: error.message })
  }

  if (error instanceof FilePurposeNotAllowedError) {
    throw new BadRequestException({ code: 40001, data: null, message: error.message })
  }

  if (error instanceof FileUploadAbortedError || error instanceof FileUploadTimeoutError) {
    throw new BadRequestException({ code: 40000, data: null, message: error.message })
  }

  if (error instanceof FileAccessDeniedError) {
    throw new ForbiddenException({ code: 40300, data: null, message: error.message })
  }

  if (error instanceof FileNotAvailableError) {
    throw new ConflictException({ code: 40900, data: null, message: error.message })
  }

  if (error instanceof FileNotFoundError) {
    throw new NotFoundException({ code: 40400, data: null, message: error.message })
  }

  if (error instanceof FileUploadFailedError) {
    throw new InternalServerErrorException({ code: 50000, data: null, message: error.message })
  }

  throw error
}
