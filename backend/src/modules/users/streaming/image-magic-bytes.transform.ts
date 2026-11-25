import { Transform, type TransformCallback } from 'node:stream'

import { PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common'

import {
  AVATAR_MAX_FILE_SIZE,
  AVATAR_STREAM_HIGH_WATER_MARK,
  type AvatarMimeType,
} from '../avatar-upload.constants.js'

export interface DetectedImageFormat {
  mimeType: AvatarMimeType
  extension: 'jpg' | 'png' | 'webp'
}

const MAGIC_HEADER_BYTES = 12

/**
 * 根据文件头部 Magic Bytes 识别真实图片格式。
 * 只支持 JPEG / PNG / WebP，明确拒绝 SVG、GIF、BMP 等其他类型。
 */
export function detectImageMagicBytes(header: Buffer): DetectedImageFormat | null {
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' }
  }

  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: 'png' }
  }

  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString('ascii') === 'RIFF' &&
    header.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: 'webp' }
  }

  return null
}

/**
 * 流式图片校验 Transform。
 *
 * - 仅缓存文件开头的 12 字节用于 Magic Bytes 校验，不将完整图片读入内存；
 * - 校验通过后发出 `validated` 事件并原样透传后续分片，完整保留背压；
 * - 超过大小限制或签名不匹配时立即以对应 HTTP 异常终止流。
 */
export class ImageMagicBytesTransform extends Transform {
  private headerBuffer: Buffer = Buffer.alloc(0)
  private validated = false
  private totalBytes = 0
  private detectedFormat: DetectedImageFormat | null = null

  constructor(private readonly maxBytes: number = AVATAR_MAX_FILE_SIZE) {
    super({ highWaterMark: AVATAR_STREAM_HIGH_WATER_MARK })
  }

  get format(): DetectedImageFormat | null {
    return this.detectedFormat
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.totalBytes += chunk.length

    if (this.totalBytes > this.maxBytes) {
      callback(
        new PayloadTooLargeException({
          code: 41300,
          data: null,
          message: '头像文件大小不能超过 2MB',
        }),
      )
      return
    }

    if (this.validated) {
      this.push(chunk)
      callback()
      return
    }

    const needed = MAGIC_HEADER_BYTES - this.headerBuffer.length
    const slice = chunk.subarray(0, needed)
    this.headerBuffer =
      this.headerBuffer.length === 0
        ? Buffer.from(slice)
        : Buffer.concat([this.headerBuffer, slice])

    if (this.headerBuffer.length < MAGIC_HEADER_BYTES) {
      callback()
      return
    }

    const format = detectImageMagicBytes(this.headerBuffer)

    if (!format) {
      this.headerBuffer = Buffer.alloc(0)
      callback(
        new UnsupportedMediaTypeException({
          code: 41500,
          data: null,
          message: '仅支持 JPEG、PNG 或 WebP 格式的图片文件',
        }),
      )
      return
    }

    this.validated = true
    this.detectedFormat = format
    this.emit('validated', format)

    this.push(this.headerBuffer)
    this.headerBuffer = Buffer.alloc(0)

    if (chunk.length > slice.length) {
      this.push(chunk.subarray(slice.length))
    }

    callback()
  }

  override _flush(callback: TransformCallback): void {
    if (!this.validated) {
      this.headerBuffer = Buffer.alloc(0)
      callback(
        new UnsupportedMediaTypeException({
          code: 41500,
          data: null,
          message: '文件内容为空或不是有效的 JPEG、PNG、WebP 图片',
        }),
      )
      return
    }

    callback()
  }
}
