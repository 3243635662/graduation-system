import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import type { Request } from 'express'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resolveFilePolicy, type FileTypePolicy } from '../file-policy.js'
import {
  FileTooLargeError,
  FileTypeNotAllowedError,
  FileUploadAbortedError,
  FileUploadFailedError,
  FileUploadTimeoutError,
} from '../file.errors.js'
import { detectFileKind } from './file-magic.transform.js'
import { UploadStagingService } from './upload-staging.service.js'

const PDF = Buffer.from('%PDF-1.7\n%staging-test-content')
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('docx-content')])

function policyWithMax(maxSizeBytes: number): FileTypePolicy {
  return { ...resolveFilePolicy('GENERAL_ATTACHMENT')!, maxSizeBytes }
}

function streamOf(content: string | Buffer): Readable {
  return Readable.from([Buffer.isBuffer(content) ? content : Buffer.from(content)])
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

async function listTempFiles(directory: string): Promise<string[]> {
  try {
    return await fs.readdir(directory)
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return []
    }

    throw error
  }
}

function multipartRequest(
  boundary: string,
  parts: Array<{
    name: string
    filename?: string
    contentType?: string
    content: string | Buffer
  }>,
): Request {
  const chunks: Buffer[] = []

  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))

    if (part.filename !== undefined) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`,
        ),
      )
      chunks.push(
        Buffer.from(`Content-Type: ${part.contentType ?? 'application/octet-stream'}\r\n`),
      )
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\n`))
    }

    chunks.push(Buffer.from('\r\n'))
    chunks.push(Buffer.isBuffer(part.content) ? part.content : Buffer.from(part.content))
    chunks.push(Buffer.from('\r\n'))
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`))

  const req = Readable.from([Buffer.concat(chunks)]) as unknown as Request

  req.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
  } as Request['headers']

  return req
}

describe('UploadStagingService', () => {
  let root: string
  let localRoot: string
  let tempRoot: string
  let service: UploadStagingService

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'gs-staging-'))
    localRoot = path.join(root, 'private')
    tempRoot = path.join(root, 'tmp')
    service = new UploadStagingService({ defaultProvider: 'LOCAL', localRoot, tempRoot })
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('正常写入 PDF：大小、SHA-256、类型正确且流可重复读取', async () => {
    const staged = await service.stageStream(streamOf(PDF), {
      originalName: '论文.pdf',
      clientMimeType: 'application/pdf',
      policy: policyWithMax(1024 * 1024),
    })

    expect(staged.sizeBytes).toBe(PDF.length)
    expect(staged.sha256).toBe(createHash('sha256').update(PDF).digest('hex'))
    expect(staged.mimeType).toBe('application/pdf')
    expect(staged.extension).toBe('pdf')
    expect(staged.originalName).toBe('论文.pdf')

    const [first, second] = await Promise.all([
      readAll(staged.streamFactory()),
      readAll(staged.streamFactory()),
    ])

    expect(first.equals(PDF)).toBe(true)
    expect(second.equals(PDF)).toBe(true)
    expect(await listTempFiles(tempRoot)).toHaveLength(1)

    await staged.cleanup()
    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('ZIP 魔数 + .docx 解析为 Word MIME', async () => {
    const staged = await service.stageStream(streamOf(DOCX), {
      originalName: '材料.docx',
      clientMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      policy: policyWithMax(1024 * 1024),
    })

    expect(staged.mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
    expect(staged.extension).toBe('docx')
    await staged.cleanup()
  })

  it('扩展名与魔数不匹配时拒绝并清理暂存', async () => {
    await expect(
      service.stageStream(streamOf(PDF), {
        originalName: '伪装.png',
        clientMimeType: 'image/png',
        policy: policyWithMax(1024 * 1024),
      }),
    ).rejects.toBeInstanceOf(FileTypeNotAllowedError)

    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('客户端 MIME 与服务端识别不一致时拒绝', async () => {
    await expect(
      service.stageStream(streamOf(PDF), {
        originalName: 'a.pdf',
        clientMimeType: 'text/plain',
        policy: policyWithMax(1024 * 1024),
      }),
    ).rejects.toBeInstanceOf(FileTypeNotAllowedError)

    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('超过大小限制时拒绝并清理暂存', async () => {
    await expect(
      service.stageStream(streamOf(PDF), {
        originalName: 'a.pdf',
        clientMimeType: 'application/pdf',
        policy: policyWithMax(10),
      }),
    ).rejects.toBeInstanceOf(FileTooLargeError)

    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('空文件被拒绝', async () => {
    await expect(
      service.stageStream(streamOf(''), {
        originalName: 'a.pdf',
        clientMimeType: 'application/pdf',
        policy: policyWithMax(1024),
      }),
    ).rejects.toBeInstanceOf(FileTypeNotAllowedError)

    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('客户端中断时中止并清理', async () => {
    const stalled = new Readable({ read() {} })
    const controller = new AbortController()

    const promise = service.stageStream(stalled, {
      originalName: 'a.pdf',
      clientMimeType: 'application/pdf',
      policy: policyWithMax(1024),
      signal: controller.signal,
      timeoutMs: 5_000,
    })

    controller.abort()

    await expect(promise).rejects.toBeInstanceOf(FileUploadAbortedError)

    stalled.destroy()
    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('上传超时时中止并清理', async () => {
    const stalled = new Readable({ read() {} })

    await expect(
      service.stageStream(stalled, {
        originalName: 'a.pdf',
        clientMimeType: 'application/pdf',
        policy: policyWithMax(1024),
        timeoutMs: 20,
      }),
    ).rejects.toBeInstanceOf(FileUploadTimeoutError)

    stalled.destroy()
    expect(await listTempFiles(tempRoot)).toHaveLength(0)
  })

  it('cleanupStaleFiles 只删除超过阈值的 .part 文件', async () => {
    await fs.mkdir(tempRoot, { recursive: true })

    const oldFile = path.join(tempRoot, 'old.part')
    const newFile = path.join(tempRoot, 'new.part')
    const otherFile = path.join(tempRoot, 'keep.txt')

    await fs.writeFile(oldFile, 'old')
    await fs.writeFile(newFile, 'new')
    await fs.writeFile(otherFile, 'keep')

    const oldTime = new Date(Date.now() - 2 * 60 * 60 * 1000)
    await fs.utimes(oldFile, oldTime, oldTime)

    const removed = await service.cleanupStaleFiles(60 * 60 * 1000)

    expect(removed).toBe(1)
    expect(await exists(oldFile)).toBe(false)
    expect(await exists(newFile)).toBe(true)
    expect(await exists(otherFile)).toBe(true)
  })

  describe('stageMultipart', () => {
    const boundary = '----gs-boundary'

    it('成功解析 file 字段并暂存', async () => {
      const req = multipartRequest(boundary, [
        { name: 'file', filename: 'a.pdf', contentType: 'application/pdf', content: PDF },
      ])

      const staged = await service.stageMultipart(req, { policy: policyWithMax(1024 * 1024) })

      expect(staged.mimeType).toBe('application/pdf')
      expect((await readAll(staged.streamFactory())).equals(PDF)).toBe(true)

      await staged.cleanup()
    })

    it.each(['objectKey', 'provider', 'uploadedById', 'path'])(
      '拒绝客户端额外字段：%s',
      async (fieldName) => {
        const req = multipartRequest(boundary, [
          { name: fieldName, content: 'evil' },
          { name: 'file', filename: 'a.pdf', contentType: 'application/pdf', content: PDF },
        ])

        await expect(
          service.stageMultipart(req, { policy: policyWithMax(1024 * 1024) }),
        ).rejects.toBeInstanceOf(FileUploadFailedError)

        expect(await listTempFiles(tempRoot)).toHaveLength(0)
      },
    )

    it('拒绝非 file 字段名的文件', async () => {
      const req = multipartRequest(boundary, [
        { name: 'upload', filename: 'a.pdf', contentType: 'application/pdf', content: PDF },
      ])

      await expect(
        service.stageMultipart(req, { policy: policyWithMax(1024 * 1024) }),
      ).rejects.toBeInstanceOf(FileUploadFailedError)

      expect(await listTempFiles(tempRoot)).toHaveLength(0)
    })

    it('超过 multipart 大小限制时拒绝并清理', async () => {
      const req = multipartRequest(boundary, [
        { name: 'file', filename: 'a.pdf', contentType: 'application/pdf', content: PDF },
      ])

      await expect(
        service.stageMultipart(req, { policy: policyWithMax(10) }),
      ).rejects.toBeInstanceOf(FileTooLargeError)

      expect(await listTempFiles(tempRoot)).toHaveLength(0)
    })
  })

  it('detectFileKind 只按文件头识别', () => {
    expect(detectFileKind(Buffer.from('%PDF-1.7'))).toBe('pdf')
    expect(detectFileKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg')
    expect(detectFileKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'png',
    )
    expect(detectFileKind(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe('zip')
    expect(detectFileKind(Buffer.from('hello'))).toBeNull()
  })
})
