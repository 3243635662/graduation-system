import type { Readable } from 'node:stream'

import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common'
import axios, { type AxiosInstance, isAxiosError } from 'axios'
import FormData from 'form-data'

import {
  AVATAR_CDN_HOSTS,
  AVATAR_DEFAULT_CDN_DOMAIN,
  AVATAR_DEFAULT_TIMEOUT_MS,
  AVATAR_STREAM_HIGH_WATER_MARK,
  AVATAR_UPSTREAM_URL_DEFAULT,
  type AvatarMimeType,
} from './avatar-upload.constants.js'
import { UpstreamUploadLimiter } from './streaming/upstream-upload-limiter.js'

export const AVATAR_HTTP_CLIENT = Symbol('AVATAR_HTTP_CLIENT')

export interface UploadAvatarStreamInput {
  stream: Readable
  filename: string
  mimeType: AvatarMimeType
  signal: AbortSignal
}

export interface UploadAvatarResult {
  url: string
  filename?: string
  storageBackend?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRetryAfter(headerValue: unknown): number | undefined {
  if (typeof headerValue !== 'string' && typeof headerValue !== 'number') return undefined
  const seconds = Number(headerValue)
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds)
  return undefined
}

function validateCdnUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ServiceUnavailableException({
      code: 50300,
      data: null,
      message: '图床返回数据缺少有效的图片地址',
    })
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new ServiceUnavailableException({
      code: 50300,
      data: null,
      message: '图床返回的图片地址格式非法',
    })
  }

  if (parsed.protocol !== 'https:') {
    throw new ServiceUnavailableException({
      code: 50300,
      data: null,
      message: '图床返回的图片地址必须使用 HTTPS 协议',
    })
  }

  if (!(AVATAR_CDN_HOSTS as readonly string[]).includes(parsed.hostname)) {
    throw new ServiceUnavailableException({
      code: 50300,
      data: null,
      message: '图床返回的图片域名不在允许的 CDN 白名单内',
    })
  }

  return parsed.toString()
}

/**
 * 第三方图床（img.scdn.io）流式上传客户端
 *
 * - 使用 form-data + Axios 直接转发 Node.js Readable Stream，不将图片读入 Buffer；
 * - 受进程级并发与滑动窗口限流保护；
 * - 严格校验 HTTP 状态码、JSON 结构、HTTPS 协议与 CDN 域名白名单。
 */
@Injectable()
export class AvatarStorageService {
  private readonly logger = new Logger(AvatarStorageService.name)
  private readonly httpClient: AxiosInstance

  constructor(
    private readonly limiter: UpstreamUploadLimiter,
    @Optional() httpClient?: AxiosInstance,
  ) {
    this.httpClient = httpClient ?? axios.create()
  }

  async uploadStream(input: UploadAvatarStreamInput): Promise<UploadAvatarResult> {
    const release = this.limiter.acquire()
    const upstreamUrl = process.env.AVATAR_UPSTREAM_URL?.trim() || AVATAR_UPSTREAM_URL_DEFAULT
    const timeoutMs = Number(process.env.AVATAR_UPLOAD_TIMEOUT_MS ?? AVATAR_DEFAULT_TIMEOUT_MS)
    const effectiveTimeout =
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : AVATAR_DEFAULT_TIMEOUT_MS

    const form = new FormData({ highWaterMark: AVATAR_STREAM_HIGH_WATER_MARK })
    form.append('image', input.stream, {
      filename: input.filename,
      contentType: input.mimeType,
    })
    form.append('outputFormat', 'auto')
    form.append('cdn_domain', AVATAR_DEFAULT_CDN_DOMAIN)
    form.append('storage_destination', 'local')

    const onAbort = () => {
      form.destroy()
    }
    input.signal.addEventListener('abort', onAbort, { once: true })

    try {
      const response = await this.httpClient.post(upstreamUrl, form, {
        headers: form.getHeaders(),
        signal: input.signal,
        timeout: effectiveTimeout,
        maxBodyLength: Infinity,
        maxContentLength: 1024 * 1024,
        validateStatus: () => true,
      })

      return this.parseUpstreamResponse(response.status, response.data, response.headers)
    } catch (error) {
      if (error instanceof HttpException) {
        throw error
      }

      if (input.signal.aborted) {
        throw new BadRequestException({
          code: 40000,
          data: null,
          message: '头像上传已取消',
        })
      }

      if (isAxiosError(error)) {
        if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
          this.logger.warn(`图床上传超时（timeout=${effectiveTimeout}ms）`)
          throw new ServiceUnavailableException({
            code: 50300,
            data: null,
            message: '图床上传超时，请稍后重试',
          })
        }

        if (error.response) {
          return this.parseUpstreamResponse(
            error.response.status,
            error.response.data,
            error.response.headers,
          )
        }
      }

      this.logger.error(
        `图床上传网络异常：${error instanceof Error ? error.message : String(error)}`,
      )
      throw new ServiceUnavailableException({
        code: 50300,
        data: null,
        message: '图床服务暂时不可用，请稍后重试',
      })
    } finally {
      input.signal.removeEventListener('abort', onAbort)
      form.destroy()
      release()
    }
  }

  private parseUpstreamResponse(
    status: number,
    data: unknown,
    headers: Record<string, unknown> = {},
  ): UploadAvatarResult {
    if (status === HttpStatus.TOO_MANY_REQUESTS) {
      const retryAfter = parseRetryAfter(headers['retry-after'])
      throw new HttpException(
        {
          code: 42900,
          data: retryAfter ? { retryAfter } : null,
          message: retryAfter
            ? `图床请求过于频繁，请在 ${retryAfter} 秒后重试`
            : '图床请求过于频繁，请稍后再试',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
      throw new PayloadTooLargeException({
        code: 41300,
        data: null,
        message: '图片超出图床允许的最大体积限制',
      })
    }

    if (status === HttpStatus.UNSUPPORTED_MEDIA_TYPE) {
      throw new UnsupportedMediaTypeException({
        code: 41500,
        data: null,
        message: '图床不支持该图片格式',
      })
    }

    if (status === HttpStatus.BAD_REQUEST) {
      const msg =
        isRecord(data) && typeof data.message === 'string' ? data.message : '图片参数校验失败'
      throw new BadRequestException({
        code: 40001,
        data: null,
        message: msg,
      })
    }

    if (status < 200 || status >= 300) {
      this.logger.warn(`图床返回异常状态码 status=${status}`)
      throw new ServiceUnavailableException({
        code: 50300,
        data: null,
        message: '图床服务暂时不可用，请稍后重试',
      })
    }

    if (!isRecord(data) || data.success !== true) {
      this.logger.warn(`图床返回异常响应结构 status=${status}`)
      throw new ServiceUnavailableException({
        code: 50300,
        data: null,
        message: '图床返回数据格式异常',
      })
    }

    const nestedData = isRecord(data.data) ? data.data : undefined
    const rawUrl = nestedData?.url ?? data.url
    const validatedUrl = validateCdnUrl(rawUrl)

    return {
      url: validatedUrl,
      filename: typeof nestedData?.filename === 'string' ? nestedData.filename : undefined,
      storageBackend:
        typeof nestedData?.storage_backend === 'string' ? nestedData.storage_backend : undefined,
    }
  }
}
