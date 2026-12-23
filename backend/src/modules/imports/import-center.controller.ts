import { PermissionCode } from '@graduation/shared'
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { NotFoundException } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Response } from 'express'
import { z } from 'zod'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { paginationSchema } from '../../common/schemas/pagination.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { ImportCenterService } from './import-center.service.js'

const importTypeSchema = z.enum([
  'ORGANIZATION_UNIT',
  'STUDENT_ROSTER',
  'PERSONNEL_ROSTER',
  'SUPERVISION_ASSIGNMENT',
  'COUNSELOR_CLASS_ASSIGNMENT',
  'ROLE_ASSIGNMENT',
])

const templateQuerySchema = z.object({
  type: importTypeSchema,
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
})

const overwriteFormFlag = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true')

const previewBodySchema = z.object({
  type: importTypeSchema,
  batchId: z.uuid().optional().nullable(),
  organizationUnitId: z.uuid().optional().nullable(),
  overwriteExisting: overwriteFormFlag,
})

const confirmBodySchema = z
  .object({
    overwriteExisting: z.boolean().optional(),
  })
  .default({})

const jobIdParamSchema = z.object({ jobId: z.uuid() })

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
  overwriteExisting: z.boolean().optional(),
})

const rowsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(['VALID', 'EXISTING', 'INVALID']).optional(),
})

const importJobListQuerySchema = paginationSchema.extend({ type: importTypeSchema })
type ImportJobListQuery = z.infer<typeof importJobListQuerySchema>

/** 统一数据导入中心：入口统一、业务类型由 type 区分 */
@ApiTags('统一导入中心')
@ApiBearerAuth('access-token')
@Controller('import-center')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class ImportCenterController {
  constructor(private readonly service: ImportCenterService) {}

  @Get('template')
  @ApiOperation({ summary: '下载对应业务类型的导入模板' })
  async template(
    @Query({ schema: templateQuerySchema }) query: z.infer<typeof templateQuerySchema>,
    @Res() response: Response,
  ) {
    const buffer = await this.service.template(query.type, query.format)
    const fileName = `${query.type}.${query.format}`

    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    response.setHeader(
      'Content-Type',
      query.format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response.send(buffer)
  }

  @Post('preview')
  @RequirePermissions(PermissionCode.USER_CREATE)
  @ApiOperation({ summary: '上传并预览导入文件（不写入业务数据）' })
  @UseInterceptors(FileInterceptor('file'))
  async preview(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: previewBodySchema }) body: z.infer<typeof previewBodySchema>,
    @UploadedFile() file?: { originalname: string; mimetype: string; buffer: Buffer },
  ) {
    if (!file) throw new BadRequestException('请上传文件')

    return this.service.preview({
      type: body.type,
      actorUserId: authUser.userId,
      batchId: body.batchId ?? null,
      organizationUnitId: body.organizationUnitId ?? null,
      overwriteExisting: body.overwriteExisting,
      fileName: file.originalname,
      mimeType: file.mimetype,
      buffer: file.buffer,
    })
  }

  @Get('jobs')
  @ApiOperation({ summary: '查询导入历史（按业务类型）' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async listJobs(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(importJobListQuerySchema) query: ImportJobListQuery,
  ) {
    return this.service.listJobs(authUser.userId, query.type, query)
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: '导入任务详情' })
  async detail(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
  ) {
    const job = await this.service.detail(authUser.userId, params.jobId)

    if (!job) throw new NotFoundException('导入任务不存在')

    return job
  }

  @Get('jobs/:jobId/rows')
  @ApiOperation({ summary: '导入行预览（含校验错误）' })
  async rows(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
    @Query({ schema: rowsQuerySchema }) query: z.infer<typeof rowsQuerySchema>,
  ) {
    return this.service.rows(authUser.userId, params.jobId, query)
  }

  @Patch('jobs/:jobId/rows')
  @RequirePermissions(PermissionCode.USER_CREATE)
  @ApiOperation({ summary: '保存预览行的单元格改动并整批重校验' })
  async editRows(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
    @Body({ schema: editRowsBodySchema }) body: z.infer<typeof editRowsBodySchema>,
  ) {
    return this.service.editRows({
      jobId: params.jobId,
      actorUserId: authUser.userId,
      edits: body.edits,
      version: body.version,
      overwriteExisting: body.overwriteExisting,
    })
  }

  @Post('jobs/:jobId/confirm')
  @RequirePermissions(PermissionCode.USER_CREATE)
  @ApiOperation({ summary: '确认导入（调用对应业务 Service 写入）' })
  async confirm(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
    @Body({ schema: confirmBodySchema }) body: z.infer<typeof confirmBodySchema>,
  ) {
    return this.service.confirm({
      jobId: params.jobId,
      actorUserId: authUser.userId,
      overwriteExisting: body.overwriteExisting,
    })
  }

  @Post('jobs/:jobId/cancel')
  @RequirePermissions(PermissionCode.USER_CREATE)
  @ApiOperation({ summary: '取消预览中的导入任务' })
  async cancel(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
  ) {
    return this.service.cancel(params.jobId, authUser.userId)
  }

  @Delete('jobs/:jobId')
  @ApiOperation({ summary: '删除本人创建的导入记录及其源文件' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '只能删除本人创建的导入记录' })
  async remove(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
  ) {
    return this.service.deleteJob(authUser.userId, params.jobId)
  }

  @Get('jobs/:jobId/invalid-rows')
  @ApiOperation({ summary: '导入任务的全部异常行（不受分页限制）' })
  async invalidRows(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
  ) {
    return this.service.invalidRows(authUser.userId, params.jobId)
  }

  @Get('jobs/:jobId/error-report')
  @ApiOperation({ summary: '下载错误行报告（CSV）' })
  async errorReport(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
    @Res() response: Response,
  ) {
    const buffer = await this.service.errorReport(authUser.userId, params.jobId)

    const fileName = `import-error-report-${params.jobId}.xlsx`

    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response.send(buffer)
  }

  @Get('jobs/:jobId/source')
  @ApiOperation({ summary: '下载导入任务的原始文件' })
  async sourceFile(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: jobIdParamSchema }) params: z.infer<typeof jobIdParamSchema>,
    @Res() response: Response,
  ) {
    const { file, result } = await this.service.sourceFile(authUser.userId, params.jobId)

    response.setHeader('Content-Type', result.contentType ?? file.mimeType)
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    )
    response.setHeader('Content-Length', String(result.contentLength))

    result.stream.on('error', () => response.destroy())
    result.stream.pipe(response)
  }
}
