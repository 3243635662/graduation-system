import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { Inject, Injectable } from '@nestjs/common'
import busboy from 'busboy'
import type { Request } from 'express'

import { STORAGE_CONFIG, type StorageConfig } from '../../storage/storage.config.js'
import {
  isClientMimeCompatible,
  sanitizeExtension,
  sanitizeOriginalName,
  type FileTypePolicy,
} from '../file-policy.js'
import {
  DEFAULT_STALE_STAGING_MS,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  FILE_UPLOAD_FIELD_NAME,
  STAGING_FILE_SUFFIX,
} from '../file.constants.js'
import {
  FileTooLargeError,
  FileTypeNotAllowedError,
  FileUploadAbortedError,
  FileUploadFailedError,
  FileUploadTimeoutError,
} from '../file.errors.js'
import { FileMagicTransform } from './file-magic.transform.js'
import { Sha256Transform } from './sha256.transform.js'

export interface StagedUpload {
  /** 实际写入字节数 */
  sizeBytes: number
  /** 基于实际接收内容计算的 SHA-256 */
  sha256: string
  /** 服务端识别出的 MIME */
  mimeType: string
  /** 服务端确认的扩展名（不含点） */
  extension: string
  /** 清洗后的展示文件名 */
  originalName: string
  /** 每次调用返回一个新的读取流（Provider 重试可用） */
  streamFactory: () => Readable
  /** 幂等清理暂存文件 */
  cleanup: () => Promise<void>
}

export interface StageStreamOptions {
  originalName: string
  clientMimeType?: string | null
  policy: FileTypePolicy
  signal?: AbortSignal
  timeoutMs?: number
}

export interface StageMultipartOptions {
  policy: FileTypePolicy
  timeoutMs?: number
}

/**
 * 上传暂存服务。
 *
 * 唯一接触 STORAGE_TEMP_ROOT 的组件：
 * 接收流 → 写暂存 → 识别类型 → 计算 SHA-256 → 输出可重复读取流；
 * 成功/失败/中断/超时都会清理暂存文件。
 */
@Injectable()
export class UploadStagingService {
  private readonly tempRoot: string

  constructor(@Inject(STORAGE_CONFIG) config: StorageConfig) {
    this.tempRoot = path.resolve(config.tempRoot)
  }

  async stageStream(stream: Readable, options: StageStreamOptions): Promise<StagedUpload> {
    await this.ensureTempRoot()

    const tempPath = path.join(this.tempRoot, `${randomUUID()}${STAGING_FILE_SUFFIX}`)
    const controller = new AbortController()
    const timeoutMs = options.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS
    const timeout = setTimeout(() => controller.abort(new FileUploadTimeoutError()), timeoutMs)
    const signal =
      options.signal === undefined
        ? controller.signal
        : AbortSignal.any([options.signal, controller.signal])

    const magic = new FileMagicTransform()
    const hash = new Sha256Transform(options.policy.maxSizeBytes)
    const output = createWriteStream(tempPath, { flags: 'wx', mode: 0o600 })

    try {
      await pipeline(stream, magic, hash, output, { signal })
    } catch (error) {
      await safeUnlink(tempPath)
      clearTimeout(timeout)

      if (error instanceof FileTooLargeError) throw error

      if (controller.signal.reason instanceof FileUploadTimeoutError) {
        throw controller.signal.reason
      }

      if (options.signal?.aborted) {
        throw new FileUploadAbortedError()
      }

      throw new FileUploadFailedError('读取上传流失败', { cause: error })
    } finally {
      clearTimeout(timeout)
    }

    const kind = magic.kind

    if (kind === null) {
      await safeUnlink(tempPath)
      throw new FileTypeNotAllowedError('无法识别文件类型')
    }

    const extension = sanitizeExtension(options.originalName)
    const resolved = options.policy.resolve(kind, extension)

    if (resolved === null) {
      await safeUnlink(tempPath)
      throw new FileTypeNotAllowedError('文件扩展名与内容不匹配')
    }

    if (!isClientMimeCompatible(options.clientMimeType, resolved.mimeType)) {
      await safeUnlink(tempPath)
      throw new FileTypeNotAllowedError('文件 MIME 与内容不匹配')
    }

    if (hash.sizeBytes === 0) {
      await safeUnlink(tempPath)
      throw new FileTypeNotAllowedError('空文件不受支持')
    }

    return {
      sizeBytes: hash.sizeBytes,
      sha256: hash.sha256,
      mimeType: resolved.mimeType,
      extension: resolved.extension,
      originalName: sanitizeOriginalName(options.originalName),
      streamFactory: () => createReadStream(tempPath),
      cleanup: () => safeUnlink(tempPath),
    }
  }

  /**
   * 解析 multipart 请求并暂存文件。
   *
   * - 只接受一个字段名为 `file` 的文件；
   * - 任何额外字段（如 objectKey/provider/uploadedById）都直接拒绝；
   * - 客户端中断、超限、格式错误均清理暂存。
   */
  async stageMultipart(req: Request, options: StageMultipartOptions): Promise<StagedUpload> {
    const contentType = req.headers['content-type']

    if (
      typeof contentType !== 'string' ||
      !contentType.toLowerCase().includes('multipart/form-data')
    ) {
      throw new FileUploadFailedError('请求格式必须为 multipart/form-data')
    }

    return new Promise<StagedUpload>((resolve, reject) => {
      let settled = false
      let fileCount = 0
      let truncated = false
      let stagedPromise: Promise<StagedUpload> | null = null

      const abortController = new AbortController()

      const bb = busboy({
        headers: req.headers,
        limits: {
          files: 1,
          fileSize: options.policy.maxSizeBytes,
          fields: 10,
          fieldSize: 1024,
        },
      })

      const cleanup = () => {
        req.off('aborted', onAbort)
        req.off('error', onRequestError)
        req.unpipe(bb)
      }

      const fail = (error: unknown) => {
        if (settled) return
        settled = true

        if (!abortController.signal.aborted) {
          abortController.abort(error)
        }

        if (!bb.destroyed) {
          bb.destroy()
        }

        // 若暂存已完成但 close 尚未到达，失败路径仍需清理
        if (stagedPromise !== null) {
          void stagedPromise.then((staged) => staged.cleanup()).catch(() => {})
        }

        cleanup()
        reject(error)
      }

      const onAbort = () => fail(new FileUploadAbortedError())

      const onRequestError = (error: Error) =>
        fail(new FileUploadFailedError('读取 multipart 请求失败', { cause: error }))

      req.on('aborted', onAbort)
      req.on('error', onRequestError)

      bb.on('field', (fieldName) => {
        // 通用上传只接受文件；任何字段都拒绝，防止客户端指定 objectKey/provider/uploadedById
        fail(new FileUploadFailedError(`不允许的 multipart 字段：${fieldName}`))
      })

      bb.on('filesLimit', () => fail(new FileUploadFailedError('一次只能上传一个文件')))
      bb.on('partsLimit', () => fail(new FileUploadFailedError('multipart 部分过多')))
      bb.on('fieldsLimit', () => fail(new FileUploadFailedError('multipart 字段过多')))

      bb.on('file', (fieldName, fileStream, info) => {
        fileCount += 1

        if (fieldName !== FILE_UPLOAD_FIELD_NAME) {
          fileStream.resume()
          fail(new FileUploadFailedError(`文件字段名必须为 ${FILE_UPLOAD_FIELD_NAME}`))
          return
        }

        if (fileCount > 1) {
          fileStream.resume()
          fail(new FileUploadFailedError('一次只能上传一个文件'))
          return
        }

        if (!info.filename?.trim()) {
          fileStream.resume()
          fail(new FileUploadFailedError('缺少文件名'))
          return
        }

        fileStream.on('limit', () => {
          truncated = true
        })

        stagedPromise = this.stageStream(fileStream, {
          originalName: info.filename,
          clientMimeType: info.mimeType,
          policy: options.policy,
          signal: abortController.signal,
          timeoutMs: options.timeoutMs,
        })

        // 失败可能先于 close 发生；先挂一个空 catch，避免未处理拒绝，真实错误由 close/fail 统一处理
        void stagedPromise.catch(() => {})
      })

      bb.on('error', (error) => {
        fail(new FileUploadFailedError('非法的 multipart 请求', { cause: error }))
      })

      bb.on('close', () => {
        if (settled) return

        if (stagedPromise === null) {
          fail(new FileUploadFailedError('缺少文件字段'))
          return
        }

        stagedPromise.then(
          async (staged) => {
            if (truncated) {
              await staged.cleanup()
              fail(new FileTooLargeError(options.policy.maxSizeBytes))
              return
            }

            if (settled) {
              await staged.cleanup()
              return
            }

            settled = true
            cleanup()
            resolve(staged)
          },
          (error) => {
            fail(truncated ? new FileTooLargeError(options.policy.maxSizeBytes) : error)
          },
        )
      })

      req.pipe(bb)
    })
  }

  /**
   * 清理超过阈值的遗留 .part 文件。
   *
   * 幂等：不存在/已被删除的文件跳过；只处理暂存目录下匹配后缀的普通文件。
   */
  async cleanupStaleFiles(
    maxAgeMs: number = DEFAULT_STALE_STAGING_MS,
    now: number = Date.now(),
  ): Promise<number> {
    let entries: string[]

    try {
      entries = await fs.readdir(this.tempRoot)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return 0
      throw error
    }

    let removed = 0

    for (const entry of entries) {
      if (!entry.endsWith(STAGING_FILE_SUFFIX)) continue

      const target = path.join(this.tempRoot, entry)

      try {
        const stat = await fs.lstat(target)

        if (!stat.isFile() || stat.mtimeMs > now - maxAgeMs) continue

        await fs.unlink(target)
        removed += 1
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error
      }
    }

    return removed
  }

  private async ensureTempRoot(): Promise<void> {
    await fs.mkdir(this.tempRoot, { recursive: true })
  }
}

async function safeUnlink(target: string): Promise<void> {
  try {
    await fs.unlink(target)
  } catch {
    // 清理是 best-effort
  }
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined

  const value = Reflect.get(error, 'code')

  return typeof value === 'string' ? value : undefined
}
