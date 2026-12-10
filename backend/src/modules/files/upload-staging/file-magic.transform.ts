import { Transform } from 'node:stream'

import type { FileKind } from '../file-policy.js'

const HEADER_BYTES = 16
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * 仅根据文件头识别内容类别。
 *
 * 不使用客户端 MIME 或文件扩展名作为唯一依据；
 * ZIP 只能识别到容器级别，具体 Office 类型由扩展名进一步解析。
 */
export function detectFileKind(header: Buffer): FileKind | null {
  if (header.length >= 5 && header.subarray(0, 5).toString('latin1') === '%PDF-') {
    return 'pdf'
  }

  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'jpeg'
  }

  if (
    header.length >= PNG_SIGNATURE.length &&
    header.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return 'png'
  }

  if (
    header.length >= 4 &&
    header[0] === 0x50 &&
    header[1] === 0x4b &&
    (header[2] === 0x03 || header[2] === 0x05 || header[2] === 0x07) &&
    (header[3] === 0x04 || header[3] === 0x06 || header[3] === 0x08)
  ) {
    return 'zip'
  }

  return null
}

/**
 * 判断文件头是否为可打印 UTF-8 文本（CSV 等无魔数格式）。
 *
 * 规则：前 16 字节不得包含 NUL 与除 \t \n \r 外的控制字符；
 * 真正的 UTF-8 合法性与 BOM 由业务解析器校验。
 */
export function detectTextHeader(header: Buffer): boolean {
  if (header.length === 0) return false

  for (const byte of header) {
    if (byte === 0x09 || byte === 0x0a || byte === 0x0d) continue
    if (byte < 0x20 || byte === 0x7f) return false
  }

  return true
}

/**
 * 透传 Transform：缓存前 16 字节用于识别，不缓存完整文件。
 */
export class FileMagicTransform extends Transform {
  private header = Buffer.alloc(0)
  private detected: FileKind | null = null

  get kind(): FileKind | null {
    return this.detected
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null, data?: Buffer) => void,
  ): void {
    if (this.detected === null && this.header.length < HEADER_BYTES) {
      const remaining = HEADER_BYTES - this.header.length
      this.header = Buffer.concat([this.header, chunk.subarray(0, remaining)])
      this.detected = detectFileKind(this.header)
    }

    callback(null, chunk)
  }

  override _flush(callback: (error?: Error | null) => void): void {
    if (this.detected === null) {
      this.detected = detectFileKind(this.header) ?? (detectTextHeader(this.header) ? 'text' : null)
    }

    callback()
  }
}
