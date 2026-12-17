import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import type { FileRecordItem, PaginatedData } from '@graduation/shared'
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Request } from 'express'

import type { FilePurpose, FileStatus, Prisma } from '../../../generated/prisma/client.js'
import type { FileObjectModel } from '../../../generated/prisma/models.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import type { AuditActor, AuditRecordInput } from '../audit/audit.types.js'
import type { StorageReadResult } from '../storage/object-storage.provider.js'
import { StorageProviderSelector } from '../storage/storage-provider.selector.js'
import { STORAGE_CONFIG, type StorageConfig } from '../storage/storage.config.js'
import { StorageInvalidRangeError, StorageObjectNotFoundError } from '../storage/storage.errors.js'
import {
  resolveFilePolicy,
  sanitizeExtension,
  sanitizeOriginalName,
  type FileTypePolicy,
} from './file-policy.js'
import {
  FileAccessDeniedError,
  FileNotAvailableError,
  FileNotFoundError,
  FilePurposeNotAllowedError,
  FileRangeNotSatisfiableError,
  FileTypeNotAllowedError,
  FileReferencedError,
  FileUploadFailedError,
} from './file.errors.js'
import { toFileObjectDto, toFileRecordDto, type FileObjectDto } from './file.types.js'
import { UploadStagingService, type StagedUpload } from './upload-staging/upload-staging.service.js'

export interface UploadFileInput {
  actorUserId: string
  purpose: FilePurpose
  stream: Readable
  originalName: string
  clientMimeType?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  signal?: AbortSignal
}

export interface UploadFromMultipartInput {
  actorUserId: string
  purpose: FilePurpose
  req: Request
  ipAddress?: string | null
  userAgent?: string | null
}

export interface FileReadAuthorization {
  /** 必须由业务模块提供：FilesModule 不凭 fileId 直接放行 */
  authorize: (file: FileObjectModel) => boolean | Promise<boolean>
  range?: { start: number; end?: number }
}

export interface DeleteFileOptions {
  actor: AuditActor
  /** 业务模块的引用检查；返回 true 表示仍被引用，禁止删除 */
  referenceCheck?: (file: FileObjectModel) => boolean | Promise<boolean>
}

/**
 * 文件元数据与生命周期编排。
 *
 * - 不直接操作 LocalStorageProvider；通过 StorageProviderSelector 按文件记录的 provider 访问；
 * - objectKey 由服务端生成；
 * - 读取授权必须由调用方（业务模块）提供；
 * - 物理删除与 DB 状态无法共用事务，采用补偿与幂等重试。
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly selector: StorageProviderSelector,
    private readonly staging: UploadStagingService,
    private readonly audit: AuditService,
    @Inject(STORAGE_CONFIG) private readonly config: StorageConfig,
  ) {}

  async uploadFromMultipart(input: UploadFromMultipartInput): Promise<FileObjectDto> {
    const policy = this.requirePolicy(input.purpose)
    const staged = await this.staging.stageMultipart(input.req, { policy })

    return this.persistStagedFile(staged, input)
  }

  async uploadFile(input: UploadFileInput): Promise<FileObjectDto> {
    const policy = this.requirePolicy(input.purpose)
    const staged = await this.staging.stageStream(input.stream, {
      originalName: input.originalName,
      clientMimeType: input.clientMimeType,
      policy,
      signal: input.signal,
    })

    return this.persistStagedFile(staged, input)
  }

  /**
   * 业务模块已在内存中拿到文件时直接落盘，不经过 multipart 暂存。
   *
   * 复用与 uploadFile 相同的 Provider 选择、写盘校验、状态机与审计链路；
   * 写入失败会抛出 FileUploadFailedError，调用方必须据此终止业务流程。
   */
  async uploadImportSource(input: {
    actorUserId: string
    originalName: string
    buffer: Buffer
  }): Promise<FileObjectDto> {
    const extension = sanitizeExtension(input.originalName)

    if (extension !== 'csv' && extension !== 'xlsx') {
      throw new FileTypeNotAllowedError('导入源文件仅支持 .csv 或 .xlsx')
    }

    const mimeType =
      extension === 'csv'
        ? 'text/csv'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    const staged: StagedUpload = {
      sizeBytes: input.buffer.byteLength,
      sha256: createHash('sha256').update(input.buffer).digest('hex'),
      mimeType,
      extension,
      originalName: sanitizeOriginalName(input.originalName),
      streamFactory: () => Readable.from(input.buffer),
      cleanup: async () => undefined,
    }

    return this.persistStagedFile(staged, {
      actorUserId: input.actorUserId,
      purpose: 'GENERAL_ATTACHMENT',
      stream: Readable.from(input.buffer),
      originalName: staged.originalName,
      clientMimeType: mimeType,
    })
  }

  /** 内部元数据查询；调用方必须自行完成业务授权 */
  async getFileMetadata(fileId: string): Promise<FileObjectDto> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } })

    if (file === null) throw new FileNotFoundError(fileId)

    return toFileObjectDto(file)
  }

  /** 管理端文件记录列表；不返回 objectKey / bucket / region */
  async listFileRecords(query: {
    page: number
    pageSize: number
    status?: FileStatus
    purpose?: FilePurpose
    keyword?: string
  }): Promise<PaginatedData<FileRecordItem>> {
    const where: Prisma.FileObjectWhereInput = {}

    if (query.status !== undefined) where.status = query.status
    if (query.purpose !== undefined) where.purpose = query.purpose
    if (query.keyword !== undefined && query.keyword.trim() !== '') {
      where.originalName = { contains: query.keyword.trim() }
    }

    const skip = (query.page - 1) * query.pageSize
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.fileObject.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        include: { uploadedBy: { select: { realName: true } } },
      }),
      this.prisma.fileObject.count({ where }),
    ])

    return {
      list: rows.map(toFileRecordDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
      pageCount: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    }
  }

  /**
   * 受控读取。
   *
   * authorize 由业务模块提供；仅 status=AVAILABLE 可读；
   * 按 file.provider 选择 Provider，绝不按当前默认 Provider 重选。
   */
  async openReadStream(
    fileId: string,
    input: FileReadAuthorization,
  ): Promise<{ file: FileObjectModel; result: StorageReadResult }> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } })

    if (file === null) throw new FileNotFoundError(fileId)

    const allowed = await input.authorize(file)

    if (!allowed) throw new FileAccessDeniedError()

    if (file.status !== 'AVAILABLE') throw new FileNotAvailableError(file.status)

    const provider = this.selector.select(file.provider)

    try {
      const result = await provider.getObject({
        key: file.objectKey,
        range: input.range,
        // 按文件记录的位置读取，不按当前默认 Provider 的配置
        location: { bucketName: file.bucketName, region: file.region },
      })

      return { file, result }
    } catch (error) {
      if (error instanceof StorageInvalidRangeError) {
        throw new FileRangeNotSatisfiableError(error.totalSize)
      }

      if (error instanceof StorageObjectNotFoundError) {
        throw new FileNotAvailableError(file.status)
      }

      throw new FileUploadFailedError('读取文件失败', { cause: error })
    }
  }

  /**
   * 删除文件。
   *
   * 调用方必须已确认业务引用；本方法只做状态机、Provider 选择与物理删除。
   * 删除失败保留 objectKey/sizeBytes/sha256/etag 等定位与校验信息。
   */
  async deleteFile(fileId: string, options: DeleteFileOptions): Promise<FileObjectDto> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } })

    if (file === null) throw new FileNotFoundError(fileId)

    if (file.status === 'DELETED') return toFileObjectDto(file)

    if (file.status !== 'AVAILABLE' && file.status !== 'DELETE_FAILED') {
      throw new FileNotAvailableError(file.status)
    }

    const auditSource = options.actor.type === 'SYSTEM' ? 'SYSTEM' : 'WEB'

    if (options.referenceCheck !== undefined && (await options.referenceCheck(file))) {
      await this.recordAuditSafely({
        actor: options.actor,
        action: 'file.object.delete',
        targetType: 'FILE_OBJECT',
        targetId: fileId,
        result: 'FAILURE',
        source: auditSource,
        errorCode: 'FILE_REFERENCED',
      })

      throw new FileReferencedError(fileId)
    }

    const claimed = await this.prisma.fileObject.updateMany({
      where: { id: fileId, status: { in: ['AVAILABLE', 'DELETE_FAILED'] } },
      data: { status: 'DELETING', failureCode: null },
    })

    if (claimed.count === 0) {
      const current = await this.prisma.fileObject.findUnique({ where: { id: fileId } })

      if (current === null) throw new FileNotFoundError(fileId)

      if (current.status === 'DELETED' || current.status === 'DELETING') {
        return toFileObjectDto(current)
      }

      throw new FileNotAvailableError(current.status)
    }

    const provider = this.selector.select(file.provider)

    try {
      await provider.deleteObject(file.objectKey, {
        bucketName: file.bucketName,
        region: file.region,
      })
    } catch (error) {
      await this.markDeleteFailed(fileId, 'FILE_STORAGE_DELETE_FAILED')
      await this.recordAuditSafely({
        actor: options.actor,
        action: 'file.object.delete',
        targetType: 'FILE_OBJECT',
        targetId: fileId,
        result: 'FAILURE',
        source: auditSource,
        errorCode: 'FILE_STORAGE_DELETE_FAILED',
      })

      throw new FileUploadFailedError('删除物理对象失败', { cause: error })
    }

    const updated = await this.prisma.fileObject.update({
      where: { id: fileId },
      data: { status: 'DELETED', deletedAt: new Date(), failureCode: null },
    })

    await this.recordAuditSafely({
      actor: options.actor,
      action: 'file.object.delete',
      targetType: 'FILE_OBJECT',
      targetId: fileId,
      result: 'SUCCESS',
      source: auditSource,
      after: {
        provider: file.provider,
        sizeBytes: String(file.sizeBytes),
        sha256: file.sha256,
      },
    })

    return toFileObjectDto(updated)
  }

  /** 通用附件删除入口：仅本人、仅 GENERAL_ATTACHMENT、无业务引用 */
  async deleteOwnedGeneralAttachment(fileId: string, actorUserId: string): Promise<FileObjectDto> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } })

    if (file === null) throw new FileNotFoundError(fileId)

    if (file.purpose !== 'GENERAL_ATTACHMENT') {
      throw new FileAccessDeniedError('该文件由业务模块管理，不能通过通用接口删除')
    }

    if (file.uploadedById !== actorUserId) {
      throw new FileAccessDeniedError('只能删除本人上传的通用附件')
    }

    return this.deleteFile(fileId, { actor: { type: 'USER', userId: actorUserId } })
  }

  /**
   * 管理端删除：仅持 SYSTEM_FILE_DELETE 的角色可经控制器守卫调用。
   *
   * - 仍被进行中的导入任务引用时拒绝，避免删掉正在使用的源文件；
   * - 已结束的任务保留历史记录，物理删除成功后把 fileId 置空（与 schema 约定一致）；
   * - 物理对象按 FileObject.provider 选择本地磁盘或七牛云，失败则保留元数据待重试。
   */
  async deleteManagedFile(fileId: string, actorUserId: string): Promise<FileObjectDto> {
    const activeJobs = await this.prisma.importJob.count({
      where: {
        fileId,
        status: { in: ['PENDING', 'VALIDATING', 'PREVIEWED', 'IMPORTING'] },
      },
    })

    if (activeJobs > 0) {
      await this.recordAuditSafely({
        actor: { type: 'USER', userId: actorUserId },
        action: 'file.object.delete',
        targetType: 'FILE_OBJECT',
        targetId: fileId,
        result: 'FAILURE',
        source: 'WEB',
        errorCode: 'FILE_REFERENCED',
        after: { activeImportJobs: activeJobs },
      })

      throw new FileReferencedError(fileId)
    }

    const deleted = await this.deleteFile(fileId, {
      actor: { type: 'USER', userId: actorUserId },
    })

    if (deleted.status === 'DELETED') {
      const detached = await this.prisma.importJob.updateMany({
        where: { fileId },
        data: { fileId: null },
      })

      if (detached.count > 0) {
        await this.recordAuditSafely({
          actor: { type: 'USER', userId: actorUserId },
          action: 'file.object.detach',
          targetType: 'IMPORT_JOB',
          targetId: null,
          result: 'SUCCESS',
          source: 'WEB',
          after: { fileId, detachedJobs: detached.count },
        })
      }
    }

    return deleted
  }

  /**
   * 清理过期临时文件。
   *
   * 幂等：状态 CAS + Provider 删除幂等；单次最多处理 100 条，
   * 调度由 Phase 4 负责。
   */
  async cleanupExpiredTemporaryFiles(
    now: Date = new Date(),
  ): Promise<{ scanned: number; deleted: number; failed: number }> {
    const files = await this.prisma.fileObject.findMany({
      where: { isTemporary: true, expiresAt: { lte: now }, status: 'AVAILABLE' },
      take: 100,
    })

    let deleted = 0
    let failed = 0

    for (const file of files) {
      try {
        await this.deleteFile(file.id, {
          actor: { type: 'SYSTEM', label: 'system.file-cleanup' },
        })
        deleted += 1
      } catch {
        failed += 1
      }
    }

    return { scanned: files.length, deleted, failed }
  }

  private async persistStagedFile(
    staged: StagedUpload,
    input: UploadFromMultipartInput | UploadFileInput,
  ): Promise<FileObjectDto> {
    const policy = this.requirePolicy(input.purpose)
    const objectKey = this.buildObjectKey(input.purpose, staged.extension)
    const provider = this.selector.select(this.config.defaultProvider)

    let created: FileObjectModel

    try {
      created = await this.prisma.fileObject.create({
        data: {
          originalName: staged.originalName,
          objectKey,
          provider: this.config.defaultProvider,
          // 记录文件实际所在位置；LOCAL 无此概念，保持 null
          bucketName: provider.bucketName ?? null,
          region: provider.region ?? null,
          mimeType: staged.mimeType,
          extension: staged.extension,
          sizeBytes: BigInt(staged.sizeBytes),
          sha256: staged.sha256,
          purpose: input.purpose,
          status: 'VERIFYING',
          uploadedById: input.actorUserId,
          isTemporary: policy.isTemporary,
          expiresAt: null,
        },
      })
    } catch (error) {
      await staged.cleanup()
      await this.recordUploadFailure(input, 'FILE_DB_CREATE_FAILED')
      throw new FileUploadFailedError('创建文件记录失败', { cause: error })
    }

    let etag: string | null = null

    try {
      const stored = await provider.putObject({
        key: objectKey,
        streamFactory: staged.streamFactory,
        sizeBytes: staged.sizeBytes,
        contentType: staged.mimeType,
        sha256: staged.sha256,
      })

      etag = stored.etag ?? null

      const head = await provider.headObject(objectKey)

      if (head === null) {
        throw new FileUploadFailedError('对象写入后校验失败')
      }
    } catch (error) {
      await this.markFailed(created.id, 'FILE_STORAGE_WRITE_FAILED')
      await staged.cleanup()
      await this.recordUploadFailure(input, 'FILE_STORAGE_WRITE_FAILED')

      throw error instanceof FileUploadFailedError
        ? error
        : new FileUploadFailedError('对象写入失败', { cause: error })
    }

    try {
      const updated = await this.prisma.fileObject.update({
        where: { id: created.id },
        data: {
          status: 'AVAILABLE',
          uploadedAt: new Date(),
          sizeBytes: BigInt(staged.sizeBytes),
          sha256: staged.sha256,
          etag,
        },
      })

      await staged.cleanup()
      await this.recordUploadSuccess(input, updated, staged)

      return toFileObjectDto(updated)
    } catch (error) {
      /*
       * DB 已记录对象但最终状态更新失败：尝试撤销刚写入的物理对象，避免孤儿文件。
       * 若撤销也失败，保留 VERIFYING 记录，由 Phase 4 对账处理。
       */
      try {
        await provider.deleteObject(objectKey)
      } catch {
        this.logger.warn(`文件补偿删除失败 objectKey=${objectKey}`)
      }

      await staged.cleanup()
      await this.recordUploadFailure(input, 'FILE_DB_FINALIZE_FAILED')

      throw new FileUploadFailedError('更新文件状态失败', { cause: error })
    }
  }

  private requirePolicy(purpose: string): FileTypePolicy {
    const policy = resolveFilePolicy(purpose)

    if (policy === null) throw new FilePurposeNotAllowedError(purpose)

    return policy
  }

  private buildObjectKey(purpose: FilePurpose, extension: string, now: Date = new Date()): string {
    const year = String(now.getUTCFullYear())
    const month = String(now.getUTCMonth() + 1).padStart(2, '0')

    return `${purpose.toLowerCase()}/${year}/${month}/${randomUUID()}.${extension}`
  }

  private async markFailed(fileId: string, failureCode: string): Promise<void> {
    try {
      await this.prisma.fileObject.update({
        where: { id: fileId },
        data: { status: 'FAILED', failureCode },
      })
    } catch (error) {
      this.logger.warn(
        `标记文件失败状态失败 fileId=${fileId}`,
        error instanceof Error ? error.stack : String(error),
      )
    }
  }

  private async markDeleteFailed(fileId: string, failureCode: string): Promise<void> {
    try {
      await this.prisma.fileObject.update({
        where: { id: fileId },
        data: { status: 'DELETE_FAILED', failureCode },
      })
    } catch (error) {
      this.logger.warn(
        `标记删除失败状态失败 fileId=${fileId}`,
        error instanceof Error ? error.stack : String(error),
      )
    }
  }

  private async recordUploadSuccess(
    input: UploadFromMultipartInput | UploadFileInput,
    file: FileObjectModel,
    staged: StagedUpload,
  ): Promise<void> {
    await this.recordAuditSafely({
      actor: { type: 'USER', userId: input.actorUserId },
      action: 'file.object.upload',
      targetType: 'FILE_OBJECT',
      targetId: file.id,
      result: 'SUCCESS',
      source: 'WEB',
      after: {
        purpose: input.purpose,
        provider: file.provider,
        sizeBytes: String(staged.sizeBytes),
        sha256: staged.sha256,
        mimeType: staged.mimeType,
      },
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    })
  }

  private async recordUploadFailure(
    input: UploadFromMultipartInput | UploadFileInput,
    errorCode: string,
  ): Promise<void> {
    await this.recordAuditSafely({
      actor: { type: 'USER', userId: input.actorUserId },
      action: 'file.object.upload',
      targetType: 'FILE_OBJECT',
      targetId: null,
      result: 'FAILURE',
      source: 'WEB',
      errorCode,
      after: { purpose: input.purpose },
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    })
  }

  /** 审计是 best-effort：物理对象已写入时，不因审计失败让上传整体失败 */
  private async recordAuditSafely(input: AuditRecordInput): Promise<void> {
    try {
      await this.audit.record(input)
    } catch (error) {
      this.logger.warn(
        `文件审计写入失败 action=${input.action} target=${input.targetType}:${input.targetId ?? '-'}`,
        error instanceof Error ? error.stack : String(error),
      )
    }
  }
}
