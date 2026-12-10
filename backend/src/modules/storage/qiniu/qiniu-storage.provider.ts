import { Readable, Transform } from 'node:stream'

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type GetObjectCommandOutput,
} from '@aws-sdk/client-s3'

import type { StorageProvider } from '../../../../generated/prisma/client.js'
import type {
  GetObjectInput,
  ObjectLocation,
  ObjectStorageProvider,
  PutObjectInput,
  StorageReadResult,
  StoredObjectMetadata,
} from '../object-storage.provider.js'
import { normalizeRange } from '../storage-range.util.js'
import { assertBucketName, type QiniuStorageConfig, type StorageConfig } from '../storage.config.js'
import {
  StorageConfigurationError,
  StorageInvalidRangeError,
  StorageObjectNotFoundError,
  StorageSizeMismatchError,
  StorageUnavailableError,
} from '../storage.errors.js'
import { isRetryableStorageError, mapQiniuError } from './qiniu-error.mapper.js'

/** 流式 Body 无法被 SDK 自动重放，因此每次重试都必须重新调用 streamFactory */
const PUT_MAX_ATTEMPTS = 2

/**
 * 构建七牛 Kodo 的 S3 兼容客户端。
 *
 * - forcePathStyle：规避 S3 空间名与 Bucket 名不一致时的 DNS 歧义；
 * - maxAttempts: 1：禁止 SDK 重放已被消费的上传流，重试由 Provider 新建流完成；
 * - checksum 仅在必需时计算：七牛兼容表未声明新版默认校验和头。
 */
export function createQiniuS3Client(config: QiniuStorageConfig): S3Client {
  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 1,
  })
}

/**
 * 七牛 Kodo（S3 兼容）Provider。
 *
 * 边界与 LocalStorageProvider 一致：只做 Put/Get/Head/Delete 与错误映射，
 * 不解析 multipart、不算 SHA-256、不管理暂存目录、不暴露公开 URL 或预签名。
 *
 * 覆盖保护：七牛官方 S3 兼容文档未声明 PutObject 支持 `If-None-Match` 条件写，
 * 因此本 Provider 声明为 `best-effort`：会发送条件请求头并把 412 映射为冲突，
 * 但真正的防覆盖依赖后端生成的高唯一 objectKey（`{purpose}/{yyyy}/{MM}/{uuid}.{ext}`）。
 */
export class QiniuStorageProvider implements ObjectStorageProvider {
  readonly provider: StorageProvider = 'QINIU_S3'
  readonly bucketName: string
  readonly region: string
  readonly writeConflictProtection = 'best-effort' as const

  private readonly client: S3Client

  constructor(config: StorageConfig, client?: S3Client) {
    const qiniu = config.qiniu

    if (qiniu === undefined) {
      throw new StorageConfigurationError('QINIU_S3 Provider 需要完整的七牛配置')
    }

    this.bucketName = qiniu.bucket
    this.region = qiniu.region
    this.client = client ?? createQiniuS3Client(qiniu)
  }

  async putObject(input: PutObjectInput): Promise<StoredObjectMetadata> {
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0) {
      throw new StorageSizeMismatchError(input.sizeBytes, 0)
    }

    const bucket = this.resolveBucket()
    let lastError: unknown

    for (let attempt = 1; attempt <= PUT_MAX_ATTEMPTS; attempt += 1) {
      // 每次都取新流；同一 Readable 绝不重复消费
      const source = input.streamFactory()
      let sent = 0
      const counter = new CountingTransform((bytes) => {
        sent = bytes
      })

      source.on('error', (error: unknown) => {
        counter.destroy(error instanceof Error ? error : new Error('上传流异常中断'))
      })
      source.pipe(counter)

      try {
        const response = await this.client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: input.key,
            Body: counter,
            ContentLength: input.sizeBytes,
            ContentType: input.contentType,
            ...(input.ifNoneMatch === true ? { IfNoneMatch: '*' } : {}),
          }),
        )

        if (sent !== input.sizeBytes) {
          // 远端已落盘但字节数不符：先撤销本次写入，再按契约报错
          await this.deleteQuietly(bucket, input.key)
          throw new StorageSizeMismatchError(input.sizeBytes, sent)
        }

        return {
          key: input.key,
          sizeBytes: input.sizeBytes,
          etag: stripQuotes(response.ETag),
        }
      } catch (error) {
        lastError = error

        const mapped = mapQiniuError(error, 'putObject', input.key)

        if (attempt === PUT_MAX_ATTEMPTS || !isRetryableStorageError(error)) {
          throw mapped
        }
      } finally {
        source.destroy()
        counter.destroy()
      }
    }

    throw mapQiniuError(lastError, 'putObject', input.key)
  }

  async getObject(input: GetObjectInput): Promise<StorageReadResult> {
    const bucket = this.resolveBucket(input.location)
    const key = input.key

    if (input.range === undefined) {
      const response = await this.sendGet(bucket, key)
      const body = toNodeReadable(response.Body)
      const contentLength = toNumber(response.ContentLength) ?? 0

      return {
        stream: body,
        totalSize: contentLength,
        contentLength,
        partial: false,
        contentType: response.ContentType ?? null,
        etag: stripQuotes(response.ETag),
        lastModified: response.LastModified,
      }
    }

    // 先取完整对象大小，才能执行与 Local 一致的 Range 边界算法
    const head = await this.headObject(key, input.location)

    if (head === null) throw new StorageObjectNotFoundError(key)

    const totalSize = head.sizeBytes
    const range = normalizeRange(input.range, totalSize)

    if (range === undefined) throw new StorageInvalidRangeError(totalSize)

    let response: GetObjectCommandOutput

    try {
      response = await this.sendGet(bucket, key, `bytes=${range.start}-${range.end}`)
    } catch (error) {
      if (error instanceof StorageInvalidRangeError) {
        throw new StorageInvalidRangeError(totalSize)
      }

      throw error
    }

    const body = toNodeReadable(response.Body)
    const contentRange = parseContentRange(response.ContentRange)
    const expectedLength = range.end - range.start + 1

    if (contentRange === undefined) {
      /*
       * 服务端忽略 Range（返回 200 全量）：Provider 内部降级为服务端切片，
       * 对上层保持相同的 StorageReadResult 契约。
       */
      return {
        stream: createRangeSlicer(body, range.start, expectedLength),
        totalSize,
        contentLength: expectedLength,
        partial: true,
        contentType: response.ContentType ?? null,
        etag: stripQuotes(response.ETag),
        contentRange: `bytes ${range.start}-${range.end}/${totalSize}`,
        lastModified: response.LastModified,
      }
    }

    const returnedTotal = contentRange.total > 0 ? contentRange.total : totalSize

    return {
      stream: body,
      totalSize: returnedTotal,
      contentLength: toNumber(response.ContentLength) ?? contentRange.end - contentRange.start + 1,
      partial: true,
      contentType: response.ContentType ?? null,
      etag: stripQuotes(response.ETag),
      contentRange: `bytes ${contentRange.start}-${contentRange.end}/${returnedTotal}`,
      lastModified: response.LastModified,
    }
  }

  async headObject(key: string, location?: ObjectLocation): Promise<StoredObjectMetadata | null> {
    const bucket = this.resolveBucket(location)

    try {
      const response = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))

      return {
        key,
        sizeBytes: toNumber(response.ContentLength) ?? 0,
        etag: stripQuotes(response.ETag),
        lastModified: response.LastModified,
      }
    } catch (error) {
      const mapped = mapQiniuError(error, 'headObject', key)

      // 只有真正的对象不存在才返回 null；权限与凭证错误必须继续抛出
      if (mapped instanceof StorageObjectNotFoundError) return null

      throw mapped
    }
  }

  async deleteObject(key: string, location?: ObjectLocation): Promise<void> {
    const bucket = this.resolveBucket(location)

    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    } catch (error) {
      const mapped = mapQiniuError(error, 'deleteObject', key)

      // 七牛 S3 删除不存在的对象通常已返回成功；若显式 404 仍按幂等处理
      if (mapped instanceof StorageObjectNotFoundError) return

      throw mapped
    }
  }

  private async sendGet(
    bucket: string,
    key: string,
    range?: string,
  ): Promise<GetObjectCommandOutput> {
    try {
      return await this.client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ...(range === undefined ? {} : { Range: range }),
        }),
      )
    } catch (error) {
      throw mapQiniuError(error, 'getObject', key)
    }
  }

  /** 按文件记录解析 Bucket；未记录时回退到当前配置 */
  private resolveBucket(location?: ObjectLocation): string {
    const recordedRegion = location?.region?.trim()

    if (recordedRegion !== undefined && recordedRegion !== '' && recordedRegion !== this.region) {
      throw new StorageConfigurationError(
        `文件记录的 region（${recordedRegion}）与当前七牛配置（${this.region}）不一致`,
      )
    }

    const recordedBucket = location?.bucketName?.trim()
    const bucket =
      recordedBucket !== undefined && recordedBucket !== '' ? recordedBucket : this.bucketName

    return assertBucketName(bucket)
  }

  private async deleteQuietly(bucket: string, key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    } catch {
      // 补偿删除是 best-effort，不覆盖随后的字节数错误
    }
  }
}

/** 统计实际写入字节数；同时把上游错误透传给 S3Client */
class CountingTransform extends Transform {
  private total = 0

  constructor(private readonly onCount: (bytes: number) => void) {
    super()
  }

  override _transform(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null, data?: Buffer) => void,
  ): void {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    this.total += buffer.length
    this.onCount(this.total)
    callback(null, buffer)
  }
}

function toNodeReadable(body: unknown): Readable {
  if (body instanceof Readable) return body

  if (isReadableLike(body)) return body

  throw new StorageUnavailableError('七牛 GetObject 响应体不是 Node.js Readable')
}

/** 结构判断：SDK 在 Node 运行时返回 Readable，其它环境可能是兼容流对象 */
function isReadableLike(value: unknown): value is Readable {
  if (typeof value !== 'object' || value === null) return false

  const pipe = Reflect.get(value, 'pipe')

  return typeof pipe === 'function'
}

/** 服务端忽略 Range 时的本地切片，保持上层契约不变 */
function createRangeSlicer(source: Readable, start: number, length: number): Readable {
  return Readable.from(sliceRange(source, start, length))
}

async function* sliceRange(
  source: Readable,
  start: number,
  length: number,
): AsyncGenerator<Buffer> {
  let skipped = 0
  let emitted = 0

  try {
    for await (const chunk of source) {
      let buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)

      if (skipped < start) {
        const skip = Math.min(start - skipped, buffer.length)
        skipped += skip
        buffer = buffer.subarray(skip)
      }

      if (emitted >= length) break
      if (buffer.length === 0) continue

      const take = Math.min(length - emitted, buffer.length)
      emitted += take

      yield buffer.subarray(0, take)
    }
  } finally {
    source.destroy()
  }
}

function parseContentRange(
  value: string | undefined,
): { start: number; end: number; total: number } | undefined {
  if (value === undefined) return undefined

  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/.exec(value.trim())

  if (match === null) return undefined

  const start = Number(match[1])
  const end = Number(match[2])
  const total = Number(match[3])

  if (![start, end, total].every((item) => Number.isSafeInteger(item))) return undefined

  return { start, end, total }
}

/** ETag 去掉双引号，与数据库 VARCHAR(128) 存储一致 */
function stripQuotes(value: string | undefined): string | undefined {
  if (value === undefined) return undefined

  return value.replace(/^"|"$/g, '')
}

function toNumber(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
