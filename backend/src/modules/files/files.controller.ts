import type { FileRecordItem, PaginatedData } from '@graduation/shared'
import { PermissionCode } from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger'
import type { SchemaObject } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { z } from 'zod'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator.js'
import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { getClientIp } from '../auth/utils/client-ip.util.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  FileAccessDeniedError,
  FileNotAvailableError,
  FileNotFoundError,
  FilePurposeNotAllowedError,
  FileReferencedError,
  FileTooLargeError,
  FileTypeNotAllowedError,
  FileUploadAbortedError,
  FileUploadFailedError,
  FileUploadTimeoutError,
} from './file.errors.js'
import { fileUploadQuerySchema, type FileUploadQuery } from './file.schema.js'
import type { FileObjectDto } from './file.types.js'
import { FilesService } from './files.service.js'

const fileObjectSchema: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    originalName: { type: 'string' },
    mimeType: { type: 'string' },
    extension: { type: 'string' },
    sizeBytes: { type: 'string', description: 'BigInt 转为十进制字符串' },
    sha256: { type: 'string', nullable: true },
    purpose: {
      type: 'string',
      enum: [
        'ORGANIZATION_IMPORT_SOURCE',
        'STUDENT_BATCH_IMPORT_SOURCE',
        'THESIS_SUBMISSION',
        'OPENING_REPORT',
        'TASK_DOCUMENT',
        'DEFENSE_MATERIAL',
        'GENERAL_ATTACHMENT',
      ],
    },
    status: {
      type: 'string',
      enum: [
        'PENDING_UPLOAD',
        'UPLOADING',
        'VERIFYING',
        'AVAILABLE',
        'FAILED',
        'DELETING',
        'DELETE_FAILED',
        'DELETED',
      ],
    },
    provider: { type: 'string', enum: ['LOCAL', 'QINIU_S3'] },
    uploadedAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
  },
}

const fileRecordsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      'PENDING_UPLOAD',
      'UPLOADING',
      'VERIFYING',
      'AVAILABLE',
      'FAILED',
      'DELETING',
      'DELETE_FAILED',
      'DELETED',
    ])
    .optional(),
  purpose: z
    .enum([
      'ORGANIZATION_IMPORT_SOURCE',
      'STUDENT_BATCH_IMPORT_SOURCE',
      'THESIS_SUBMISSION',
      'OPENING_REPORT',
      'TASK_DOCUMENT',
      'DEFENSE_MATERIAL',
      'GENERAL_ATTACHMENT',
    ])
    .optional(),
  keyword: z.string().trim().max(100).optional(),
})

/**
 * 通用文件接口。
 *
 * 只开放边界明确的通用附件上传/删除与管理端文件记录查看/取回；
 * 业务文件读取与删除由业务模块完成授权后调用 FilesService，
 * 管理端取回由 SYSTEM_FILE_READ 守卫控制，避免任何登录用户凭 fileId 直接下载。
 */
@ApiTags('文件管理')
@ApiBearerAuth('access-token')
@Controller('files')
@UseGuards(AccessTokenGuard, PermissionsGuard)
@RequirePermissions()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post()
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({
    windowMs: 60_000,
    limit: 30,
    message: '文件上传过于频繁，请稍后再试',
    keyBy: (req) =>
      `files:upload:${(req as Request & { user?: AuthUserContext }).user?.userId ?? req.ip ?? 'unknown'}`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: '待上传文件（仅限 GENERAL_ATTACHMENT 允许的类型，最大 50MB）',
        },
      },
    },
  })
  @ApiOperation({
    summary: '上传通用附件',
    description:
      '仅允许 GENERAL_ATTACHMENT 用途；uploadedById 来自登录态，objectKey/provider 由服务端生成。',
  })
  @ApiSuccessResponse({ description: '上传成功', dataSchema: fileObjectSchema })
  @ApiErrorResponse({ status: 400, code: 40001, message: '请求参数校验失败' })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 413, code: 41300, message: '文件大小超过限制' })
  @ApiErrorResponse({ status: 415, code: 41500, message: '文件类型不在允许范围内' })
  @ApiErrorResponse({ status: 429, code: 42900, message: '文件上传过于频繁，请稍后再试' })
  async upload(
    @CurrentUser() authUser: AuthUserContext,
    @Req() req: Request,
    @Query({ schema: fileUploadQuerySchema }) query: FileUploadQuery,
  ): Promise<FileObjectDto> {
    try {
      return await this.filesService.uploadFromMultipart({
        actorUserId: authUser.userId,
        purpose: query.purpose,
        req,
        ipAddress: getClientIp(req),
        userAgent: req.headers['user-agent'] ?? null,
      })
    } catch (error) {
      return this.toHttpError(error)
    }
  }

  @Get('records')
  @RequirePermissions(PermissionCode.SYSTEM_FILE_READ)
  @ApiOperation({ summary: '分页查看文件上传记录' })
  async listRecords(
    @Query({ schema: fileRecordsQuerySchema })
    query: z.infer<typeof fileRecordsQuerySchema>,
  ): Promise<PaginatedData<FileRecordItem>> {
    return this.filesService.listFileRecords(query)
  }

  @Get('records/:id/content')
  @RequirePermissions(PermissionCode.SYSTEM_FILE_READ)
  @ApiParam({ name: 'id', description: '文件 ID（UUID）' })
  @ApiOperation({ summary: '取回文件记录对应的原始文件' })
  async downloadRecord(
    @Param({ schema: idParamSchema }) params: IdParam,
    @Res() response: Response,
  ): Promise<void> {
    try {
      const { file, result } = await this.filesService.openReadStream(params.id, {
        authorize: () => true,
      })

      response.setHeader('Content-Type', result.contentType ?? file.mimeType)
      response.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      )
      response.setHeader('Content-Length', String(result.contentLength))

      result.stream.on('error', () => response.destroy())
      result.stream.pipe(response)
    } catch (error) {
      this.toHttpError(error)
    }
  }

  @Delete('records/:id')
  @RequirePermissions(PermissionCode.SYSTEM_FILE_DELETE)
  @ApiParam({ name: 'id', description: '文件 ID（UUID）' })
  @ApiOperation({ summary: '删除文件记录并删除物理对象' })
  async removeRecord(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<FileObjectDto> {
    try {
      return await this.filesService.deleteManagedFile(params.id, authUser.userId)
    } catch (error) {
      return this.toHttpError(error)
    }
  }

  @Delete(':id')
  @ApiParam({ name: 'id', description: '文件 ID（UUID）' })
  @ApiOperation({
    summary: '删除本人上传的通用附件',
    description: '仅允许 GENERAL_ATTACHMENT 且无业务引用；业务文件由对应业务模块删除。',
  })
  @ApiSuccessResponse({ description: '删除成功', dataSchema: fileObjectSchema })
  @ApiErrorResponse({ status: 401, code: 40101, message: '未登录或登录状态已失效' })
  @ApiErrorResponse({ status: 403, code: 40300, message: '无权删除该文件' })
  @ApiErrorResponse({ status: 404, code: 40400, message: '文件不存在' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '文件仍被业务引用或状态不允许删除' })
  async remove(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<FileObjectDto> {
    try {
      return await this.filesService.deleteOwnedGeneralAttachment(params.id, authUser.userId)
    } catch (error) {
      return this.toHttpError(error)
    }
  }

  private toHttpError(error: unknown): never {
    if (error instanceof FileTooLargeError) {
      throw new PayloadTooLargeException({
        code: 41300,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FileTypeNotAllowedError) {
      throw new UnsupportedMediaTypeException({
        code: 41500,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FilePurposeNotAllowedError) {
      throw new BadRequestException({
        code: 40001,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FileUploadAbortedError || error instanceof FileUploadTimeoutError) {
      throw new BadRequestException({
        code: 40000,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FileAccessDeniedError) {
      throw new ForbiddenException({
        code: 40300,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FileReferencedError || error instanceof FileNotAvailableError) {
      throw new ConflictException({
        code: 40900,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FileNotFoundError) {
      throw new NotFoundException({
        code: 40400,
        data: null,
        message: error.message,
      })
    }

    if (error instanceof FileUploadFailedError) {
      throw new InternalServerErrorException({
        code: 50000,
        data: null,
        message: error.message,
      })
    }

    throw error
  }
}
