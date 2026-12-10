import { PassThrough } from 'node:stream'

import {
  BadRequestException,
  HttpException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common'
import type { AxiosInstance } from 'axios'
import { AxiosError } from 'axios'
import FormData from 'form-data'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AvatarStorageService } from './avatar-storage.service.js'
import { UpstreamUploadLimiter } from './streaming/upstream-upload-limiter.js'

function createStream(): PassThrough {
  const s = new PassThrough()
  s.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
  return s
}

describe('AvatarStorageService', () => {
  let limiter: UpstreamUploadLimiter

  beforeEach(() => {
    limiter = new UpstreamUploadLimiter(2, 5, 5_000, 120, 60_000)
  })

  it('使用 FormData 流式上传并校验 data.url（ESA CDN）', async () => {
    const post = vi.fn(async (_url: string, body: unknown) => {
      expect(body).toBeInstanceOf(FormData)
      return {
        status: 200,
        headers: {},
        data: {
          success: true,
          url: 'https://esaimg.cdn1.vip/i/fallback.webp',
          data: {
            url: 'https://esaimg.cdn1.vip/i/abc.webp',
            filename: 'abc.webp',
            storage_backend: 'local',
          },
        },
      }
    })

    const service = new AvatarStorageService(limiter, { post } as unknown as AxiosInstance)
    const result = await service.uploadStream({
      stream: createStream(),
      filename: 'avatar.png',
      mimeType: 'image/png',
      signal: new AbortController().signal,
    })

    expect(result).toEqual({
      url: 'https://esaimg.cdn1.vip/i/abc.webp',
      filename: 'abc.webp',
      storageBackend: 'local',
    })
    expect(limiter.getActiveCount()).toBe(0)
  })

  it('拒绝非 HTTPS 或非白名单域名的图床响应', async () => {
    const post = vi.fn(async () => ({
      status: 200,
      headers: {},
      data: {
        success: true,
        data: { url: 'https://evil.example.com/i/abc.webp' },
      },
    }))

    const service = new AvatarStorageService(limiter, { post } as unknown as AxiosInstance)

    await expect(
      service.uploadStream({
        stream: createStream(),
        filename: 'avatar.png',
        mimeType: 'image/png',
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException)
    expect(limiter.getActiveCount()).toBe(0)
  })

  it('正确映射图床 400 / 413 / 415 / 429 / 500 状态码', async () => {
    const makeService = (status: number, headers: Record<string, string> = {}) =>
      new AvatarStorageService(new UpstreamUploadLimiter(5, 20, 5_000, 120, 60_000), {
        post: vi.fn(async () => ({
          status,
          headers,
          data: { success: false, message: 'upstream error' },
        })),
      } as unknown as AxiosInstance)

    const baseInput = () => ({
      stream: createStream(),
      filename: 'avatar.png',
      mimeType: 'image/png' as const,
      signal: new AbortController().signal,
    })

    await expect(makeService(400).uploadStream(baseInput())).rejects.toBeInstanceOf(
      BadRequestException,
    )
    await expect(makeService(413).uploadStream(baseInput())).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    )
    await expect(makeService(415).uploadStream(baseInput())).rejects.toBeInstanceOf(
      UnsupportedMediaTypeException,
    )
    await expect(makeService(500).uploadStream(baseInput())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    )

    try {
      await makeService(429, { 'retry-after': '12' }).uploadStream(baseInput())
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException)
      expect((error as HttpException).getStatus()).toBe(429)
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 42900,
        data: { retryAfter: 12 },
      })
    }
  })

  it('图床请求超时时映射为 503 并释放并发槽位', async () => {
    const timeoutErr = new AxiosError('timeout of 20000ms exceeded', 'ECONNABORTED')
    const post = vi.fn(async () => {
      throw timeoutErr
    })

    const service = new AvatarStorageService(limiter, { post } as unknown as AxiosInstance)

    await expect(
      service.uploadStream({
        stream: createStream(),
        filename: 'avatar.png',
        mimeType: 'image/png',
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException)
    expect(limiter.getActiveCount()).toBe(0)
  })

  it('超过全局并发上限时拒绝新请求', async () => {
    const pendingResolvers: Array<() => void> = []
    const post = vi.fn(
      () =>
        new Promise((resolve) => {
          pendingResolvers.push(() =>
            resolve({
              status: 200,
              headers: {},
              data: { success: true, data: { url: 'https://esaimg.cdn1.vip/i/ok.webp' } },
            }),
          )
        }),
    )

    const service = new AvatarStorageService(limiter, { post } as unknown as AxiosInstance)
    const p1 = service.uploadStream({
      stream: createStream(),
      filename: 'a.png',
      mimeType: 'image/png',
      signal: new AbortController().signal,
    })
    const p2 = service.uploadStream({
      stream: createStream(),
      filename: 'b.png',
      mimeType: 'image/png',
      signal: new AbortController().signal,
    })

    await expect(
      service.uploadStream({
        stream: createStream(),
        filename: 'c.png',
        mimeType: 'image/png',
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(HttpException)

    pendingResolvers.forEach((r) => r())
    await Promise.all([p1, p2])
    expect(limiter.getActiveCount()).toBe(0)
  })
})
