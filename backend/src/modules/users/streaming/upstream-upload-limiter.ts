import { HttpException, HttpStatus, Injectable } from '@nestjs/common'

import {
  AVATAR_UPSTREAM_CONCURRENCY_LIMIT,
  AVATAR_UPSTREAM_LONG_WINDOW_LIMIT,
  AVATAR_UPSTREAM_LONG_WINDOW_MS,
  AVATAR_UPSTREAM_SHORT_WINDOW_LIMIT,
  AVATAR_UPSTREAM_SHORT_WINDOW_MS,
} from '../avatar-upload.constants.js'

/**
 * 进程级上游图床请求保护器
 *
 * 1. 限制服务端同时进行的上游图床上传数量；
 * 2. 按图床公开 API 出口 IP 限流规则（5s/5次、60s/120次）做全局滑动窗口保护，
 *    避免多用户并发上传触发图床 429 封禁。
 */
@Injectable()
export class UpstreamUploadLimiter {
  private activeCount = 0
  private readonly shortWindowTimestamps: number[] = []
  private readonly longWindowTimestamps: number[] = []

  constructor(
    private readonly maxConcurrent = AVATAR_UPSTREAM_CONCURRENCY_LIMIT,
    private readonly shortLimit = AVATAR_UPSTREAM_SHORT_WINDOW_LIMIT,
    private readonly shortWindowMs = AVATAR_UPSTREAM_SHORT_WINDOW_MS,
    private readonly longLimit = AVATAR_UPSTREAM_LONG_WINDOW_LIMIT,
    private readonly longWindowMs = AVATAR_UPSTREAM_LONG_WINDOW_MS,
  ) {}

  acquire(): () => void {
    const now = Date.now()
    this.pruneExpired(now)

    if (this.activeCount >= this.maxConcurrent) {
      throw new HttpException(
        {
          code: 42900,
          data: null,
          message: '当前上传头像人数较多，请稍后再试',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    if (
      this.shortWindowTimestamps.length >= this.shortLimit ||
      this.longWindowTimestamps.length >= this.longLimit
    ) {
      const retryAfterSec = this.estimateRetryAfterSeconds(now)
      throw new HttpException(
        {
          code: 42900,
          data: { retryAfter: retryAfterSec },
          message: `图床上传频率已达上限，请在 ${retryAfterSec} 秒后重试`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    this.activeCount += 1
    this.shortWindowTimestamps.push(now)
    this.longWindowTimestamps.push(now)

    let released = false
    return () => {
      if (released) return
      released = true
      this.activeCount = Math.max(0, this.activeCount - 1)
    }
  }

  getActiveCount(): number {
    return this.activeCount
  }

  private pruneExpired(now: number): void {
    while (
      this.shortWindowTimestamps.length > 0 &&
      now - this.shortWindowTimestamps[0]! >= this.shortWindowMs
    ) {
      this.shortWindowTimestamps.shift()
    }

    while (
      this.longWindowTimestamps.length > 0 &&
      now - this.longWindowTimestamps[0]! >= this.longWindowMs
    ) {
      this.longWindowTimestamps.shift()
    }
  }

  private estimateRetryAfterSeconds(now: number): number {
    let waitMs = 1000

    if (this.shortWindowTimestamps.length >= this.shortLimit && this.shortWindowTimestamps[0]) {
      waitMs = Math.max(waitMs, this.shortWindowMs - (now - this.shortWindowTimestamps[0]))
    }

    if (this.longWindowTimestamps.length >= this.longLimit && this.longWindowTimestamps[0]) {
      waitMs = Math.max(waitMs, this.longWindowMs - (now - this.longWindowTimestamps[0]))
    }

    return Math.max(1, Math.ceil(waitMs / 1000))
  }
}
