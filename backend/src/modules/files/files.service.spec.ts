import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import type { Request } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FilePurpose, FileStatus, StorageProvider } from '../../../generated/prisma/client.js'
import type { FileObjectModel } from '../../../generated/prisma/models.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { LocalStorageProvider } from '../storage/local/local-storage.provider.js'
import type {
  GetObjectInput,
  ObjectLocation,
  ObjectStorageProvider,
  PutObjectInput,
  StorageReadResult,
  StoredObjectMetadata,
} from '../storage/object-storage.provider.js'
import { StorageProviderRegistry } from '../storage/storage-provider.registry.js'
import { StorageProviderSelector } from '../storage/storage-provider.selector.js'
import type { StorageConfig } from '../storage/storage.config.js'
import {
  FileAccessDeniedError,
  FileNotAvailableError,
  FileNotFoundError,
  FilePurposeNotAllowedError,
  FileRangeNotSatisfiableError,
  FileReferencedError,
  FileUploadFailedError,
} from './file.errors.js'
import { fileUploadQuerySchema } from './file.schema.js'
import { FilesService, type UploadFileInput } from './files.service.js'
import { UploadStagingService } from './upload-staging/upload-staging.service.js'

const PDF = Buffer.from('%PDF-1.7\n%files-service-test-content')

type Data = Record<string, unknown>

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asDate(value: unknown): Date | null {
  return value instanceof Date ? value : null
}

function asStatus(value: unknown): FileStatus {
  return typeof value === 'string' ? (value as FileStatus) : 'PENDING_UPLOAD'
}

function asProvider(value: unknown): StorageProvider {
  return value === 'QINIU_S3' ? 'QINIU_S3' : 'LOCAL'
}

function asPurpose(value: unknown): FilePurpose {
  return typeof value === 'string' ? (value as FilePurpose) : 'GENERAL_ATTACHMENT'
}

function createFakePrisma() {
  const rows = new Map<string, FileObjectModel>()
  const importJobs: Array<{ fileId: string | null; status: string }> = []

  const api = {
    fileObject: {
      async create(args: { data: Data }): Promise<FileObjectModel> {
        const now = new Date()
        const rawSize = args.data.sizeBytes
        const row: FileObjectModel = {
          id: randomUUID(),
          originalName: asString(args.data.originalName),
          objectKey: asString(args.data.objectKey),
          provider: asProvider(args.data.provider),
          bucketName: typeof args.data.bucketName === 'string' ? args.data.bucketName : null,
          region: typeof args.data.region === 'string' ? args.data.region : null,
          mimeType: asString(args.data.mimeType),
          extension: asString(args.data.extension),
          sizeBytes:
            typeof rawSize === 'bigint'
              ? rawSize
              : BigInt(typeof rawSize === 'number' ? rawSize : 0),
          sha256: typeof args.data.sha256 === 'string' ? args.data.sha256 : null,
          etag: typeof args.data.etag === 'string' ? args.data.etag : null,
          purpose: asPurpose(args.data.purpose),
          status: asStatus(args.data.status),
          failureCode: typeof args.data.failureCode === 'string' ? args.data.failureCode : null,
          uploadedById: asString(args.data.uploadedById),
          isTemporary: args.data.isTemporary === true,
          expiresAt: asDate(args.data.expiresAt),
          uploadedAt: asDate(args.data.uploadedAt),
          deletedAt: asDate(args.data.deletedAt),
          createdAt: now,
          updatedAt: now,
        }

        rows.set(row.id, row)
        return row
      },

      async findUnique(args: { where: { id: string } }): Promise<FileObjectModel | null> {
        return rows.get(args.where.id) ?? null
      },

      async update(args: { where: { id: string }; data: Data }): Promise<FileObjectModel> {
        const row = rows.get(args.where.id)

        if (row === undefined) {
          throw Object.assign(new Error('not found'), { code: 'P2025' })
        }

        const updated = { ...row, ...args.data, updatedAt: new Date() } as FileObjectModel
        rows.set(args.where.id, updated)
        return updated
      },

      async updateMany(args: {
        where: { id: string; status?: { in?: unknown } }
        data: Data
      }): Promise<{ count: number }> {
        const row = rows.get(args.where.id)

        if (row === undefined) return { count: 0 }

        const allowed = args.where.status?.in

        if (Array.isArray(allowed) && !allowed.includes(row.status)) {
          return { count: 0 }
        }

        rows.set(args.where.id, { ...row, ...args.data, updatedAt: new Date() } as FileObjectModel)
        return { count: 1 }
      },

      async findMany(args: {
        where?: {
          isTemporary?: boolean
          status?: string
          expiresAt?: { lte?: unknown }
        }
        take?: number
      }): Promise<FileObjectModel[]> {
        let list = [...rows.values()]

        if (args.where?.isTemporary !== undefined) {
          list = list.filter((row) => row.isTemporary === args.where?.isTemporary)
        }

        if (args.where?.status !== undefined) {
          list = list.filter((row) => row.status === args.where?.status)
        }

        const lte = args.where?.expiresAt?.lte

        if (lte instanceof Date) {
          list = list.filter(
            (row) => row.expiresAt !== null && row.expiresAt.getTime() <= lte.getTime(),
          )
        }

        if (args.take !== undefined) list = list.slice(0, args.take)

        return list
      },
    },
    importJob: {
      async count(args: {
        where: { fileId: string; status?: { in?: string[] } }
      }): Promise<number> {
        return importJobs.filter(
          (job) =>
            job.fileId === args.where.fileId &&
            (args.where.status?.in === undefined || args.where.status.in.includes(job.status)),
        ).length
      },
      async updateMany(args: {
        where: { fileId: string }
        data: { fileId: null }
      }): Promise<{ count: number }> {
        let count = 0

        for (const job of importJobs) {
          if (job.fileId === args.where.fileId) {
            job.fileId = args.data.fileId
            count += 1
          }
        }

        return { count }
      },
    },
  }

  return { api, rows, importJobs }
}

function pdfStream(): Readable {
  return Readable.from([PDF])
}

/** 内存版 QINIU_S3 Provider：记录每次调用的 location，便于断言选择逻辑 */
class RecordingQiniuProvider implements ObjectStorageProvider {
  readonly provider: StorageProvider = 'QINIU_S3'
  readonly bucketName = 'history-bucket'
  readonly region = 'cn-south-1'
  readonly objects = new Map<string, Buffer>()
  lastLocation: ObjectLocation | undefined

  async putObject(input: PutObjectInput): Promise<StoredObjectMetadata> {
    const chunks: Buffer[] = []

    for await (const chunk of input.streamFactory()) chunks.push(Buffer.from(chunk as Buffer))

    const body = Buffer.concat(chunks)
    this.objects.set(input.key, body)

    return { key: input.key, sizeBytes: body.length, etag: 'qiniu-etag' }
  }

  async getObject(input: GetObjectInput): Promise<StorageReadResult> {
    this.lastLocation = input.location

    const body = this.objects.get(input.key)

    if (body === undefined) throw new Error('missing object')

    const start = input.range?.start ?? 0
    const end = input.range?.end ?? body.length - 1
    const slice = body.subarray(start, end + 1)

    return {
      stream: Readable.from([slice]),
      totalSize: body.length,
      contentLength: slice.length,
      partial: input.range !== undefined,
      contentType: 'application/pdf',
      contentRange: input.range === undefined ? undefined : `bytes ${start}-${end}/${body.length}`,
    }
  }

  async headObject(key: string, location?: ObjectLocation): Promise<StoredObjectMetadata | null> {
    this.lastLocation = location

    const body = this.objects.get(key)

    return body === undefined ? null : { key, sizeBytes: body.length }
  }

  async deleteObject(key: string, location?: ObjectLocation): Promise<void> {
    this.lastLocation = location
    this.objects.delete(key)
  }
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk))
  }

  return Buffer.concat(chunks)
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

function multipartRequest(boundary: string): Request {
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\n`),
    Buffer.from('Content-Disposition: form-data; name="file"; filename="a.pdf"\r\n'),
    Buffer.from('Content-Type: application/pdf\r\n\r\n'),
    PDF,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])

  const req = Readable.from([body]) as unknown as Request
  req.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
  } as Request['headers']

  return req
}

describe('FilesService', () => {
  let root: string
  let localRoot: string
  let tempRoot: string
  let config: StorageConfig
  let registry: StorageProviderRegistry
  let selector: StorageProviderSelector
  let staging: UploadStagingService
  let audit: { record: ReturnType<typeof vi.fn> }
  let fake: ReturnType<typeof createFakePrisma>
  let service: FilesService

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'gs-files-'))
    localRoot = path.join(root, 'private')
    tempRoot = path.join(root, 'tmp')
    config = { defaultProvider: 'LOCAL', localRoot, tempRoot }

    const local = new LocalStorageProvider(config)
    registry = new StorageProviderRegistry()
    registry.register(local)
    selector = new StorageProviderSelector(registry)
    staging = new UploadStagingService(config)
    audit = { record: vi.fn().mockResolvedValue({}) }
    fake = createFakePrisma()
    service = new FilesService(
      fake.api as unknown as PrismaService,
      selector,
      staging,
      audit as unknown as AuditService,
      config,
    )
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  async function upload(overrides: Partial<UploadFileInput> = {}) {
    return service.uploadFile({
      actorUserId: 'u1',
      purpose: 'GENERAL_ATTACHMENT',
      stream: pdfStream(),
      originalName: 'a.pdf',
      clientMimeType: 'application/pdf',
      ...overrides,
    })
  }

  it('上传成功：状态、大小字符串、SHA-256、物理文件与审计', async () => {
    const dto = await upload()

    expect(dto.status).toBe('AVAILABLE')
    expect(dto.provider).toBe('LOCAL')
    expect(dto.sizeBytes).toBe(String(PDF.length))
    expect(dto.sha256).toMatch(/^[0-9a-f]{64}$/)

    const row = [...fake.rows.values()][0]

    expect(row.status).toBe('AVAILABLE')
    expect(row.objectKey).toMatch(/^general_attachment\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/)
    expect(row.objectKey).not.toContain('a.pdf')
    expect(row.uploadedById).toBe('u1')
    expect(await fs.readFile(path.join(localRoot, row.objectKey), 'utf8')).toBe(PDF.toString())
    expect(await fs.readdir(tempRoot)).toHaveLength(0)

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'file.object.upload', result: 'SUCCESS' }),
    )
  })

  it('HTTP purpose 白名单只允许 GENERAL_ATTACHMENT', () => {
    expect(fileUploadQuerySchema.safeParse({ purpose: 'GENERAL_ATTACHMENT' }).success).toBe(true)
    expect(fileUploadQuerySchema.safeParse({ purpose: 'THESIS_SUBMISSION' }).success).toBe(false)
  })

  it('非法 purpose 被拒绝', async () => {
    await expect(upload({ purpose: 'THESIS_SUBMISSION' })).rejects.toBeInstanceOf(
      FilePurposeNotAllowedError,
    )
  })

  it('数据库创建失败：不写对象、清理暂存、记录失败审计', async () => {
    fake.api.fileObject.create = async () => {
      throw new Error('db down')
    }

    await expect(upload()).rejects.toBeInstanceOf(FileUploadFailedError)

    expect(await exists(localRoot)).toBe(false)
    expect(await fs.readdir(tempRoot)).toHaveLength(0)
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'FILE_DB_CREATE_FAILED' }),
    )
  })

  it('对象存储写入失败：记录 FAILED 并保留校验元数据', async () => {
    class FailingPutProvider extends LocalStorageProvider {
      override async putObject(): Promise<never> {
        throw new Error('storage down')
      }
    }

    registry.register(new FailingPutProvider(config))

    await expect(upload()).rejects.toBeInstanceOf(FileUploadFailedError)

    const row = [...fake.rows.values()][0]

    expect(row.status).toBe('FAILED')
    expect(row.failureCode).toBe('FILE_STORAGE_WRITE_FAILED')
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(row.sizeBytes).toBe(BigInt(PDF.length))
    expect(await fs.readdir(tempRoot)).toHaveLength(0)
  })

  it('最终 DB 更新失败：删除刚写入的对象并保留 VERIFYING', async () => {
    let deleteCalls = 0

    class TrackingProvider extends LocalStorageProvider {
      override async deleteObject(key: string): Promise<void> {
        deleteCalls += 1
        return super.deleteObject(key)
      }
    }

    registry.register(new TrackingProvider(config))

    const originalUpdate = (args: { where: { id: string }; data: Data }) =>
      fake.api.fileObject.update(args)

    fake.api.fileObject.update = async (args: { where: { id: string }; data: Data }) => {
      if (args.data.status === 'AVAILABLE') throw new Error('db down')
      return originalUpdate(args)
    }

    await expect(upload()).rejects.toBeInstanceOf(FileUploadFailedError)

    const row = [...fake.rows.values()][0]

    expect(deleteCalls).toBe(1)
    expect(row.status).toBe('VERIFYING')
    expect(await exists(path.join(localRoot, row.objectKey))).toBe(false)
    expect(await fs.readdir(tempRoot)).toHaveLength(0)
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'FILE_DB_FINALIZE_FAILED' }),
    )
  })

  it('getFileMetadata 对不存在文件抛 NotFound', async () => {
    await expect(service.getFileMetadata('missing')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('受控读取：授权通过返回完整流', async () => {
    const dto = await upload()

    const { result } = await service.openReadStream(dto.id, { authorize: () => true })

    expect(result.partial).toBe(false)
    expect(result.totalSize).toBe(PDF.length)
    expect((await readAll(result.stream)).equals(PDF)).toBe(true)
  })

  it('受控读取：Range 返回部分流', async () => {
    const dto = await upload()

    const { result } = await service.openReadStream(dto.id, {
      authorize: () => true,
      range: { start: 1, end: 4 },
    })

    expect(result.partial).toBe(true)
    expect(result.contentLength).toBe(4)
    expect(result.contentRange).toBe(`bytes 1-4/${PDF.length}`)
  })

  it('受控读取：授权拒绝与非法 Range', async () => {
    const dto = await upload()

    await expect(service.openReadStream(dto.id, { authorize: () => false })).rejects.toBeInstanceOf(
      FileAccessDeniedError,
    )

    await expect(
      service.openReadStream(dto.id, {
        authorize: () => true,
        range: { start: PDF.length },
      }),
    ).rejects.toBeInstanceOf(FileRangeNotSatisfiableError)
  })

  it('受控读取：非 AVAILABLE 状态拒绝', async () => {
    const dto = await upload()

    await fake.api.fileObject.update({ where: { id: dto.id }, data: { status: 'FAILED' } })

    await expect(service.openReadStream(dto.id, { authorize: () => true })).rejects.toBeInstanceOf(
      FileNotAvailableError,
    )
  })

  it('删除成功且重复删除幂等，保留历史元数据', async () => {
    const dto = await upload()
    const row = fake.rows.get(dto.id)!

    const deleted = await service.deleteFile(dto.id, {
      actor: { type: 'USER', userId: 'u1' },
    })

    expect(deleted.status).toBe('DELETED')
    expect(await exists(path.join(localRoot, row.objectKey))).toBe(false)
    expect(fake.rows.get(dto.id)?.sizeBytes).toBe(row.sizeBytes)
    expect(fake.rows.get(dto.id)?.sha256).toBe(row.sha256)

    const again = await service.deleteFile(dto.id, {
      actor: { type: 'USER', userId: 'u1' },
    })

    expect(again.status).toBe('DELETED')
  })

  it('业务引用阻止删除', async () => {
    const dto = await upload()
    const row = fake.rows.get(dto.id)!

    await expect(
      service.deleteFile(dto.id, {
        actor: { type: 'USER', userId: 'u1' },
        referenceCheck: () => true,
      }),
    ).rejects.toBeInstanceOf(FileReferencedError)

    expect(fake.rows.get(dto.id)?.status).toBe('AVAILABLE')
    expect(await exists(path.join(localRoot, row.objectKey))).toBe(true)
  })

  it('管理端删除已结束任务引用的文件时断开任务引用', async () => {
    const dto = await upload()
    const row = fake.rows.get(dto.id)!
    fake.importJobs.push({ fileId: dto.id, status: 'SUCCEEDED' })

    const deleted = await service.deleteManagedFile(dto.id, 'u1')

    expect(deleted.status).toBe('DELETED')
    expect(await exists(path.join(localRoot, row.objectKey))).toBe(false)
    expect(fake.importJobs[0]?.fileId).toBeNull()
  })

  it('管理端删除拒绝仍在进行中的导入任务引用', async () => {
    const dto = await upload()
    fake.importJobs.push({ fileId: dto.id, status: 'IMPORTING' })

    await expect(service.deleteManagedFile(dto.id, 'u1')).rejects.toBeInstanceOf(
      FileReferencedError,
    )
    expect(fake.rows.get(dto.id)?.status).toBe('AVAILABLE')
    expect(fake.importJobs[0]?.fileId).toBe(dto.id)
  })

  it('物理删除失败：进入 DELETE_FAILED 并保留定位与校验元数据', async () => {
    class FailingDeleteProvider extends LocalStorageProvider {
      override async deleteObject(): Promise<void> {
        throw new Error('delete down')
      }
    }

    registry.register(new FailingDeleteProvider(config))

    const dto = await upload()
    const row = fake.rows.get(dto.id)!

    await expect(
      service.deleteFile(dto.id, { actor: { type: 'USER', userId: 'u1' } }),
    ).rejects.toBeInstanceOf(FileUploadFailedError)

    const after = fake.rows.get(dto.id)!

    expect(after.status).toBe('DELETE_FAILED')
    expect(after.failureCode).toBe('FILE_STORAGE_DELETE_FAILED')
    expect(after.objectKey).toBe(row.objectKey)
    expect(after.sizeBytes).toBe(row.sizeBytes)
    expect(after.sha256).toBe(row.sha256)
  })

  it('通用附件删除只允许本人且只限 GENERAL_ATTACHMENT', async () => {
    const dto = await upload()

    await expect(service.deleteOwnedGeneralAttachment(dto.id, 'other-user')).rejects.toBeInstanceOf(
      FileAccessDeniedError,
    )

    const businessFile = await fake.api.fileObject.create({
      data: {
        originalName: 'thesis.pdf',
        objectKey: 'thesis_submission/2026/12/thesis.pdf',
        provider: 'LOCAL',
        mimeType: 'application/pdf',
        extension: 'pdf',
        sizeBytes: 1n,
        purpose: 'THESIS_SUBMISSION',
        status: 'AVAILABLE',
        uploadedById: 'u1',
      },
    })

    await expect(
      service.deleteOwnedGeneralAttachment(businessFile.id, 'u1'),
    ).rejects.toBeInstanceOf(FileAccessDeniedError)

    const deleted = await service.deleteOwnedGeneralAttachment(dto.id, 'u1')
    expect(deleted.status).toBe('DELETED')
  })

  it('过期临时文件清理：删除对象并幂等', async () => {
    const key = 'general_attachment/2026/12/expired.pdf'
    const local = new LocalStorageProvider(config)

    await local.putObject({
      key,
      streamFactory: () => Readable.from([PDF]),
      sizeBytes: PDF.length,
      contentType: 'application/pdf',
    })

    const row = await fake.api.fileObject.create({
      data: {
        originalName: 'expired.pdf',
        objectKey: key,
        provider: 'LOCAL',
        mimeType: 'application/pdf',
        extension: 'pdf',
        sizeBytes: BigInt(PDF.length),
        purpose: 'GENERAL_ATTACHMENT',
        status: 'AVAILABLE',
        uploadedById: 'u1',
        isTemporary: true,
        expiresAt: new Date(Date.now() - 1_000),
      },
    })

    const result = await service.cleanupExpiredTemporaryFiles()

    expect(result.deleted).toBe(1)
    expect(fake.rows.get(row.id)?.status).toBe('DELETED')
    expect(await exists(path.join(localRoot, key))).toBe(false)

    const second = await service.cleanupExpiredTemporaryFiles()
    expect(second.scanned).toBe(0)
  })

  it('multipart 上传入口复用同一编排', async () => {
    const dto = await service.uploadFromMultipart({
      actorUserId: 'u1',
      purpose: 'GENERAL_ATTACHMENT',
      req: multipartRequest('----gs-service-boundary'),
    })

    expect(dto.status).toBe('AVAILABLE')
    expect(dto.sizeBytes).toBe(String(PDF.length))
  })

  it('QINIU_S3 上传记录 bucket/region，切换默认 Provider 后历史文件仍按自身 provider 读取与删除', async () => {
    const qiniu = new RecordingQiniuProvider()
    const local = new LocalStorageProvider(config)
    const mixedRegistry = new StorageProviderRegistry()

    mixedRegistry.register(local)
    mixedRegistry.register(qiniu)

    const mixedService = new FilesService(
      fake.api as unknown as PrismaService,
      new StorageProviderSelector(mixedRegistry),
      staging,
      audit as unknown as AuditService,
      { ...config, defaultProvider: 'QINIU_S3' },
    )

    const dto = await mixedService.uploadFile({
      actorUserId: 'u1',
      purpose: 'GENERAL_ATTACHMENT',
      stream: pdfStream(),
      originalName: 'a.pdf',
      clientMimeType: 'application/pdf',
    })

    expect(dto.provider).toBe('QINIU_S3')

    const row = fake.rows.get(dto.id)

    expect(row?.bucketName).toBe('history-bucket')
    expect(row?.region).toBe('cn-south-1')
    expect(qiniu.objects.has(row?.objectKey ?? '')).toBe(true)

    // 默认 Provider 后续切回 LOCAL，历史文件的读取与删除仍走 QINIU_S3
    const read = await mixedService.openReadStream(dto.id, { authorize: () => true })

    expect(qiniu.lastLocation).toEqual({ bucketName: 'history-bucket', region: 'cn-south-1' })
    expect((await readAll(read.result.stream)).equals(PDF)).toBe(true)

    await mixedService.deleteFile(dto.id, { actor: { type: 'USER', userId: 'u1' } })

    expect(qiniu.lastLocation).toEqual({ bucketName: 'history-bucket', region: 'cn-south-1' })
    expect(qiniu.objects.size).toBe(0)
  })
})
