import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnModuleInit,
} from '@nestjs/common'

import {
  CAPTCHA_SUCCESS_CODE,
  CaptchaConfigError,
  loadCaptchaConfig,
  type CaptchaConfig,
} from './captcha.config.js'

/** 行为验证码相关业务错误码 */
export const CAPTCHA_ERROR_CODE = {
  /** 票据缺失、无效、过期或已使用 */
  INVALID: 40020,
  /** 核验服务不可用或服务端配置错误 */
  UNAVAILABLE: 50301,
} as const

interface SiteVerifyData {
  success?: unknown
  error?: unknown
  kind?: unknown
  risk?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 壹云数据行为验证码服务端核验。
 *
 * 每个业务请求都要用前端通过验证后拿到的一次性票据调用核验接口，
 * 只有 success = true 才放行；票据只能核验一次且 2 分钟后失效。
 * 核验服务不可用时按「拒绝」处理（503），绝不跳过验证。
 */
@Injectable()
export class CaptchaService implements OnModuleInit {
  private readonly logger = new Logger(CaptchaService.name)
  private readonly config: CaptchaConfig | null
  private readonly configError: string | null

  constructor() {
    try {
      this.config = loadCaptchaConfig()
      this.configError = null
    } catch (error) {
      this.config = null
      this.configError = error instanceof CaptchaConfigError ? error.message : describeError(error)
    }
  }

  onModuleInit(): void {
    if (this.configError) {
      this.logger.error(`行为验证码配置无效：${this.configError}`)
    }
  }

  /**
   * 核验一次性票据。
   *
   * - 缺少票据或核验未通过：400 / 40020
   * - 核验服务不可用、超时、密钥错误：503 / 50301
   * - 同一 IP 连续失败过多：429 / 42900
   */
  async verifyTicket(ticket: string | undefined | null): Promise<void> {
    const normalizedTicket = typeof ticket === 'string' ? ticket.trim() : ''

    if (!normalizedTicket) {
      throw this.invalidTicket()
    }

    const config = this.ensureConfig()
    let response: Response

    try {
      response = await fetch(`${config.apiBase}/hv/v1/siteverify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: config.appId,
          app_secret: config.appSecret,
          ticket: normalizedTicket,
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      })
    } catch (error) {
      this.logger.warn(`行为验证码核验请求失败：${describeError(error)}`)
      throw this.unavailable()
    }

    if (response.status === 401) {
      this.logger.error('行为验证码核验返回 401：应用编号或应用密钥不正确')
      throw this.unavailable()
    }

    if (!response.ok) {
      this.logger.warn(`行为验证码核验接口返回 HTTP ${response.status}`)
      throw this.unavailable()
    }

    let payload: unknown

    try {
      payload = await response.json()
    } catch (error) {
      this.logger.warn(`行为验证码核验响应解析失败：${describeError(error)}`)
      throw this.unavailable()
    }

    if (!isRecord(payload)) {
      this.logger.warn('行为验证码核验响应格式不正确')
      throw this.unavailable()
    }

    const code = payload['code']

    if (code === 69316) {
      this.logger.warn('行为验证码核验失败次数过多')
      throw new HttpException(
        { code: 42900, data: null, message: '人机验证尝试过于频繁，请稍后再试' },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    if (code !== CAPTCHA_SUCCESS_CODE) {
      const message = typeof payload['message'] === 'string' ? payload['message'] : '未知错误'
      this.logger.warn(`行为验证码核验异常：${message}（${String(code)}）`)
      throw this.unavailable()
    }

    const data: SiteVerifyData = isRecord(payload['data']) ? payload['data'] : {}
    const success = data.success

    if (success !== true) {
      const reason = typeof data.error === 'string' ? data.error : 'unknown'
      this.logger.warn(`行为验证码票据未通过：${reason}`)
      throw this.invalidTicket()
    }
  }

  private ensureConfig(): CaptchaConfig {
    if (this.config) return this.config

    this.logger.error(`行为验证码未正确配置：${this.configError ?? '未知原因'}`)
    throw this.unavailable()
  }

  private invalidTicket(): BadRequestException {
    return new BadRequestException({
      code: CAPTCHA_ERROR_CODE.INVALID,
      data: null,
      message: '人机验证未通过，请重新验证',
    })
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: CAPTCHA_ERROR_CODE.UNAVAILABLE,
      data: null,
      message: '人机验证服务暂时不可用，请稍后再试',
    })
  }
}
