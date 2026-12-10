import { PassThrough, Readable, Writable } from 'node:stream'

import type { Response } from 'express'
import { describe, expect, it } from 'vitest'

import type { StorageReadResult } from '../storage/object-storage.provider.js'
import {
  buildContentDisposition,
  buildFileReadHeaders,
  buildRangeNotSatisfiableHeaders,
  pipeReadResultToResponse,
} from './file-read.util.js'

function makeResult(stream: Readable, partial: boolean): StorageReadResult {
  return {
    stream,
    totalSize: 10,
    contentLength: partial ? 3 : 10,
    partial,
    contentType: 'application/pdf',
    contentRange: partial ? 'bytes 0-2/10' : undefined,
  }
}

describe('file-read.util', () => {
  it('PDF 使用 inline，其它类型使用 attachment', () => {
    expect(
      buildContentDisposition({ originalName: 'a.pdf', mimeType: 'application/pdf' }),
    ).toContain('inline;')

    expect(
      buildContentDisposition({
        originalName: 'a.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    ).toContain('attachment;')
  })

  it('非 ASCII 文件名使用 RFC 5987 filename*', () => {
    const header = buildContentDisposition({
      originalName: '毕业论文.pdf',
      mimeType: 'application/pdf',
    })

    expect(header).toContain("filename*=UTF-8''")
    expect(header).toContain(encodeURIComponent('毕业论文.pdf'))
  })

  it('完整响应头不包含 Content-Range', () => {
    const headers = buildFileReadHeaders(
      { originalName: 'a.pdf', mimeType: 'application/pdf' },
      makeResult(Readable.from([]), false),
    )

    expect(headers['Content-Length']).toBe('10')
    expect(headers['Accept-Ranges']).toBe('bytes')
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Content-Range']).toBeUndefined()
  })

  it('206 响应头包含 Content-Range', () => {
    const headers = buildFileReadHeaders(
      { originalName: 'a.pdf', mimeType: 'application/pdf' },
      makeResult(Readable.from([]), true),
    )

    expect(headers['Content-Length']).toBe('3')
    expect(headers['Content-Range']).toBe('bytes 0-2/10')
  })

  it('416 响应头包含 Content-Range: bytes * /N', () => {
    expect(buildRangeNotSatisfiableHeaders(123)).toEqual({
      'Content-Range': 'bytes */123',
      'Accept-Ranges': 'bytes',
    })
  })

  it('客户端关闭连接时销毁读取流', () => {
    const stream = new PassThrough()
    const sink = new Writable({
      write(_chunk, _encoding, callback) {
        callback()
      },
    })

    pipeReadResultToResponse(makeResult(stream, false), sink as unknown as Response)

    sink.emit('close')

    expect(stream.destroyed).toBe(true)
  })

  it('正常管道把流写入响应', async () => {
    const stream = Readable.from(['hello'])
    const chunks: Buffer[] = []

    const sink = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.from(chunk))
        callback()
      },
    })

    const finished = new Promise<void>((resolve) => sink.on('finish', () => resolve()))

    pipeReadResultToResponse(makeResult(stream, false), sink as unknown as Response)

    await finished
    expect(Buffer.concat(chunks).toString()).toBe('hello')
  })
})
