import { createHash } from 'node:crypto'
import { Transform } from 'node:stream'

import { FileTooLargeError } from '../file.errors.js'

/**
 * 流式 SHA-256 + 字节计数 + 大小上限。
 *
 * 不把完整文件读入内存；超过上限时立即以 FileTooLargeError 终止流水线。
 */
export class Sha256Transform extends Transform {
  private readonly hash = createHash('sha256')
  private bytes = 0
  private digest: string | null = null

  constructor(private readonly maxBytes: number) {
    super()
  }

  get sizeBytes(): number {
    return this.bytes
  }

  get sha256(): string {
    if (this.digest === null) {
      throw new Error('SHA-256 尚未完成')
    }

    return this.digest
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null, data?: Buffer) => void,
  ): void {
    this.bytes += chunk.length

    if (this.bytes > this.maxBytes) {
      callback(new FileTooLargeError(this.maxBytes))
      return
    }

    this.hash.update(chunk)
    callback(null, chunk)
  }

  override _flush(callback: (error?: Error | null) => void): void {
    this.digest = this.hash.digest('hex')
    callback()
  }
}
