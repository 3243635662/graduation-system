import type { Response } from 'express'

import type { FileObjectModel } from '../../../generated/prisma/models.js'
import type { StorageReadResult } from '../storage/object-storage.provider.js'

export type FileReadHeaders = Record<string, string>

function sanitizeAsciiFilename(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
}

/** PDF 白名单使用 inline，其余使用 attachment；非 ASCII 使用 RFC 5987 filename* */
export function buildContentDisposition(
  file: Pick<FileObjectModel, 'originalName' | 'mimeType'>,
): string {
  const disposition = file.mimeType === 'application/pdf' ? 'inline' : 'attachment'
  const asciiName = sanitizeAsciiFilename(file.originalName)
  const encodedName = encodeURIComponent(file.originalName)

  return `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`
}

/** 把存储读取结果映射为 HTTP 响应头（200/206 均可用） */
export function buildFileReadHeaders(
  file: Pick<FileObjectModel, 'originalName' | 'mimeType'>,
  result: StorageReadResult,
): FileReadHeaders {
  const headers: FileReadHeaders = {
    'Content-Type': result.contentType ?? file.mimeType,
    'Content-Length': String(result.contentLength),
    'Accept-Ranges': 'bytes',
    'Content-Disposition': buildContentDisposition(file),
    'X-Content-Type-Options': 'nosniff',
  }

  if (result.partial && result.contentRange !== undefined) {
    headers['Content-Range'] = result.contentRange
  }

  return headers
}

/** 416 响应头：必须带 Content-Range: bytes * /N */
export function buildRangeNotSatisfiableHeaders(totalSize: number): FileReadHeaders {
  return {
    'Content-Range': `bytes */${totalSize}`,
    'Accept-Ranges': 'bytes',
  }
}

/**
 * 把文件流管道到 HTTP 响应，并在客户端断开时销毁读取流。
 *
 * Phase 2 不开放通用 fileId 下载端点；该函数供未来业务 Controller 使用。
 */
export function pipeReadResultToResponse(result: StorageReadResult, response: Response): void {
  const destroyStream = () => {
    if (!result.stream.destroyed) {
      result.stream.destroy()
    }
  }

  response.on('close', destroyStream)

  result.stream.on('error', () => {
    response.destroy()
  })

  result.stream.on('end', () => {
    response.off('close', destroyStream)
  })

  result.stream.pipe(response)
}
