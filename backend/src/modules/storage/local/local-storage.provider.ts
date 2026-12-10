import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { Inject, Injectable } from '@nestjs/common'

import type { StorageProvider } from '../../../../generated/prisma/client.js'
import type {
  GetObjectInput,
  ObjectStorageProvider,
  PutObjectInput,
  StorageReadResult,
  StoredObjectMetadata,
} from '../object-storage.provider.js'
import { normalizeRange } from '../storage-range.util.js'
import { STORAGE_CONFIG, type StorageConfig } from '../storage.config.js'
import {
  StorageConflictError,
  StorageInvalidKeyError,
  StorageObjectNotFoundError,
  StorageSizeMismatchError,
  StorageUnavailableError,
} from '../storage.errors.js'
import { resolveSafePath } from './local-path.util.js'

/** 硬链接不可用时允许降级到 COPYFILE_EXCL 的错误码 */
const FALLBACK_LINK_ERROR_CODES = new Set([
  'EPERM',
  'ENOTSUP',
  'EXDEV',
  'ENOSYS',
  'EOPNOTSUPP',
  'EMLINK',
])

/**
 * 本地磁盘 Provider。
 *
 * 职责边界：
 * - 只读取 STORAGE_LOCAL_ROOT；
 * - 不解析 multipart、不计算 SHA-256、不管理上传暂存目录；
 * - 写入使用同目录唯一临时文件 + 完整校验 + fsync + 不覆盖的原子发布；
 * - 读取统一执行架构文档第 8.3 节的 Range 语义。
 */
@Injectable()
export class LocalStorageProvider implements ObjectStorageProvider {
  readonly provider: StorageProvider = 'LOCAL'

  private readonly root: string

  constructor(@Inject(STORAGE_CONFIG) config: StorageConfig) {
    this.root = path.resolve(config.localRoot)
  }

  async putObject(input: PutObjectInput): Promise<StoredObjectMetadata> {
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0) {
      throw new StorageSizeMismatchError(input.sizeBytes, 0)
    }

    const absolute = resolveSafePath(this.root, input.key)
    const directory = path.dirname(absolute)

    await this.prepareDirectory(directory)

    // 与正式目标同目录，保证发布是同分区原子操作
    const tempPath = path.join(directory, `.${randomUUID()}.tmp`)

    try {
      const written = await this.writeTempFile(tempPath, input.streamFactory())

      if (written !== input.sizeBytes) {
        throw new StorageSizeMismatchError(input.sizeBytes, written)
      }

      await this.publish(tempPath, absolute, input.key)
    } catch (error) {
      await safeUnlink(tempPath)
      throw error
    }

    const stat = await this.lstatObject(absolute, input.key)

    return {
      key: input.key,
      sizeBytes: stat.size,
      lastModified: stat.mtime,
    }
  }

  async getObject(input: GetObjectInput): Promise<StorageReadResult> {
    const absolute = resolveSafePath(this.root, input.key)
    const stat = await this.lstatObject(absolute, input.key)
    const totalSize = stat.size
    const range = normalizeRange(input.range, totalSize)

    if (totalSize === 0) {
      return {
        stream: Readable.from([]),
        totalSize: 0,
        contentLength: 0,
        partial: false,
        contentType: null,
        lastModified: stat.mtime,
      }
    }

    const stream =
      range === undefined
        ? createReadStream(absolute)
        : createReadStream(absolute, { start: range.start, end: range.end })

    return {
      stream,
      totalSize,
      contentLength: range === undefined ? totalSize : range.end - range.start + 1,
      partial: range !== undefined,
      contentType: null,
      contentRange:
        range === undefined ? undefined : `bytes ${range.start}-${range.end}/${totalSize}`,
      lastModified: stat.mtime,
    }
  }

  async headObject(key: string): Promise<StoredObjectMetadata | null> {
    const absolute = resolveSafePath(this.root, key)
    const stat = await this.lstatIfExists(absolute)

    if (stat === null || stat.isSymbolicLink() || !stat.isFile()) {
      return null
    }

    return { key, sizeBytes: stat.size, lastModified: stat.mtime }
  }

  async deleteObject(key: string): Promise<void> {
    const absolute = resolveSafePath(this.root, key)

    try {
      await fs.unlink(absolute)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return
      }

      throw new StorageUnavailableError('删除本地对象失败', { cause: error })
    }
  }

  /**
   * 不覆盖的发布。
   *
   * 主路径：硬链接（link 在目标已存在时由文件系统原子失败）。
   * 降级路径：先用 `wx` 独占创建目标（等价于 COPYFILE_EXCL 的 no-overwrite 语义），
   * 再由本次操作持有的句柄写入；失败时只删除本次独占创建的目标，不使用 rename，
   * 因此既无 TOCTOU 覆盖窗口，也不会误删其它请求已发布的文件，且不依赖数据库唯一索引。
   * 保护方法以便单元测试注入"链接不可用/发布失败"场景。
   */
  protected async publish(tempPath: string, absolute: string, key: string): Promise<void> {
    try {
      await this.link(tempPath, absolute)
      await safeUnlink(tempPath)
      return
    } catch (error) {
      const code = errorCode(error)

      if (code === 'EEXIST') {
        throw new StorageConflictError(key)
      }

      if (code === undefined || !FALLBACK_LINK_ERROR_CODES.has(code)) {
        throw new StorageUnavailableError('原子发布本地对象失败', { cause: error })
      }
    }

    let handle: FileHandle

    try {
      // wx：目标已存在时由文件系统原子拒绝，确保不覆盖
      handle = await fs.open(absolute, 'wx', 0o600)
    } catch (error) {
      if (errorCode(error) === 'EEXIST') {
        throw new StorageConflictError(key)
      }

      throw new StorageUnavailableError('降级发布本地对象失败', { cause: error })
    }

    let completed = false

    try {
      await this.writeFromTemp(handle, tempPath)
      await handle.sync()
      completed = true
    } catch (error) {
      throw new StorageUnavailableError('降级发布本地对象失败', { cause: error })
    } finally {
      await handle.close().catch(() => {})

      if (!completed) {
        /*
         * 只有本次 `wx` 独占创建成功才会进入这里，故该路径上的不完整文件必然属于本次操作。
         * 并发请求只可能得到 EEXIST 并提前抛冲突，不会发布到同一路径，因此不会误删他人文件。
         */
        await safeUnlink(absolute)
      }
    }

    await safeUnlink(tempPath)
  }

  /** 硬链接；独立方法便于测试降级路径 */
  protected async link(tempPath: string, absolute: string): Promise<void> {
    await fs.link(tempPath, absolute)
  }

  /** 降级发布时把暂存文件写入独占创建的目标；独立方法便于测试中途 I/O 异常 */
  protected async writeFromTemp(handle: FileHandle, tempPath: string): Promise<void> {
    const source = createReadStream(tempPath)

    try {
      for await (const chunk of source) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        let offset = 0

        while (offset < buffer.length) {
          // position 省略时写入当前文件偏移，循环处理短写
          const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset)

          if (bytesWritten === 0) {
            throw new StorageUnavailableError('降级发布写入未取得进展')
          }

          offset += bytesWritten
        }
      }
    } finally {
      source.destroy()
    }
  }

  private async writeTempFile(tempPath: string, stream: Readable): Promise<number> {
    let written = 0

    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        written += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk))
        callback(null, chunk)
      },
    })

    const output = createWriteStream(tempPath, { flags: 'wx', mode: 0o600 })

    try {
      await pipeline(stream, counter, output)
    } catch (error) {
      output.destroy()
      throw new StorageUnavailableError('写入本地临时文件失败', { cause: error })
    }

    await this.syncFile(tempPath)
    await this.syncDirectory(path.dirname(tempPath))

    return written
  }

  private async syncFile(filePath: string): Promise<void> {
    // Windows 上对只读句柄 fsync 会报 EPERM，因此使用可写句柄
    const handle = await fs.open(filePath, 'r+')

    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  private async syncDirectory(directory: string): Promise<void> {
    // Windows 不支持对目录 fsync，失败时忽略（不影响数据已写入的事实）
    try {
      const handle = await fs.open(directory, 'r')

      try {
        await handle.sync()
      } finally {
        await handle.close()
      }
    } catch {
      // best-effort
    }
  }

  private async prepareDirectory(directory: string): Promise<void> {
    await this.ensureRoot()

    const relative = path.relative(this.root, directory)

    if (relative !== '') {
      let current = this.root

      for (const segment of relative.split(path.sep)) {
        if (segment === '') continue

        current = path.join(current, segment)
        const stat = await this.lstatIfExists(current)

        if (stat === null) {
          try {
            await fs.mkdir(current)
          } catch (error) {
            // 并发创建同一目录时另一请求已创建，继续走后续校验
            if (errorCode(error) !== 'EEXIST') {
              throw error
            }
          }
          continue
        }

        if (stat.isSymbolicLink()) {
          throw new StorageInvalidKeyError('存储路径包含符号链接')
        }

        if (!stat.isDirectory()) {
          throw new StorageInvalidKeyError('存储路径段不是目录')
        }
      }
    }

    const realRoot = await fs.realpath(this.root)
    const realDirectory = await fs.realpath(directory)
    const realRootWithSeparator = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`

    if (realDirectory !== realRoot && !realDirectory.startsWith(realRootWithSeparator)) {
      throw new StorageInvalidKeyError('存储路径越出根目录')
    }
  }

  private async ensureRoot(): Promise<void> {
    const stat = await this.lstatIfExists(this.root)

    if (stat === null) {
      await fs.mkdir(this.root, { recursive: true })
      return
    }

    if (stat.isSymbolicLink()) {
      throw new StorageInvalidKeyError('存储根目录不能是符号链接')
    }

    if (!stat.isDirectory()) {
      throw new StorageInvalidKeyError('存储根目录不是目录')
    }
  }

  private async lstatObject(absolute: string, key: string) {
    let stat

    try {
      stat = await fs.lstat(absolute)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        throw new StorageObjectNotFoundError(key)
      }

      throw new StorageUnavailableError('读取本地对象失败', { cause: error })
    }

    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new StorageObjectNotFoundError(key)
    }

    return stat
  }

  private async lstatIfExists(target: string) {
    try {
      return await fs.lstat(target)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return null
      }

      throw error
    }
  }
}

/** 读取 Node 文件系统错误的 code，避免不安全的类型断言 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined

  const value = Reflect.get(error, 'code')

  return typeof value === 'string' ? value : undefined
}

/** 清理临时文件；失败不覆盖原始错误 */
async function safeUnlink(target: string): Promise<void> {
  try {
    await fs.unlink(target)
  } catch {
    // 清理是 best-effort，不影响调用方错误语义
  }
}
