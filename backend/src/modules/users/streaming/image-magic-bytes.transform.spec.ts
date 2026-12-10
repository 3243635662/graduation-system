import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'

import {
  type DetectedImageFormat,
  ImageMagicBytesTransform,
} from './image-magic-bytes.transform.js'

function createPngBuffer(totalSize = 64): Buffer {
  const buf = Buffer.alloc(totalSize, 0x11)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  return buf
}

function createJpegBuffer(totalSize = 64): Buffer {
  const buf = Buffer.alloc(totalSize, 0x22)
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(buf, 0)
  return buf
}

function createWebpBuffer(totalSize = 64): Buffer {
  const buf = Buffer.alloc(totalSize, 0x33)
  Buffer.from('RIFF', 'ascii').copy(buf, 0)
  Buffer.from('WEBP', 'ascii').copy(buf, 8)
  return buf
}

async function collectThroughTransform(
  chunks: Buffer[],
  maxBytes?: number,
): Promise<{ output: Buffer; format: DetectedImageFormat | null }> {
  const transform = new ImageMagicBytesTransform(maxBytes)
  let detected: DetectedImageFormat | null = null
  transform.on('validated', (fmt: DetectedImageFormat) => {
    detected = fmt
  })

  const outChunks: Buffer[] = []
  transform.on('data', (chunk: Buffer) => outChunks.push(chunk))

  await pipeline(Readable.from(chunks), transform)
  return { output: Buffer.concat(outChunks), format: detected }
}

describe('ImageMagicBytesTransform', () => {
  it('校验通过 JPEG 并完整透传流数据', async () => {
    const src = createJpegBuffer(128)
    const { output, format } = await collectThroughTransform([src])
    expect(format).toEqual({ mimeType: 'image/jpeg', extension: 'jpg' })
    expect(output.equals(src)).toBe(true)
  })

  it('校验通过 PNG（含分片跨 Magic Bytes 边界）', async () => {
    const src = createPngBuffer(64)
    const chunks = [src.subarray(0, 4), src.subarray(4, 9), src.subarray(9)]
    const { output, format } = await collectThroughTransform(chunks)
    expect(format).toEqual({ mimeType: 'image/png', extension: 'png' })
    expect(output.equals(src)).toBe(true)
  })

  it('校验通过 WebP', async () => {
    const src = createWebpBuffer(64)
    const { output, format } = await collectThroughTransform([src])
    expect(format).toEqual({ mimeType: 'image/webp', extension: 'webp' })
    expect(output.equals(src)).toBe(true)
  })

  it('拒绝 SVG 文本内容', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    await expect(collectThroughTransform([svg])).rejects.toBeInstanceOf(
      UnsupportedMediaTypeException,
    )
  })

  it('拒绝 GIF89a 签名', async () => {
    const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;')
    await expect(collectThroughTransform([gif])).rejects.toBeInstanceOf(
      UnsupportedMediaTypeException,
    )
  })

  it('拒绝不足 12 字节的空或截断文件', async () => {
    await expect(collectThroughTransform([Buffer.from([0x89, 0x50, 0x4e])])).rejects.toBeInstanceOf(
      UnsupportedMediaTypeException,
    )
  })

  it('超出大小上限时立即中止并抛出 PayloadTooLargeException', async () => {
    const src = createPngBuffer(1024)
    await expect(collectThroughTransform([src], 512)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    )
  })
})
