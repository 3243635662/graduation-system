import { BadRequestException, HttpException, ServiceUnavailableException } from '@nestjs/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CaptchaConfigError, loadCaptchaConfig } from './captcha.config.js'
import { CAPTCHA_ERROR_CODE, CaptchaService } from './captcha.service.js'

const ENV_KEYS = [
  'CAPTCHA_APP_ID',
  'APP_ID',
  'CAPTCHA_KEY',
  'CAPTCHA_APP_SECRET',
  'CAPTCHA_API_BASE',
  'CAPTCHA_TIMEOUT_MS',
] as const

type EnvKey = (typeof ENV_KEYS)[number]

function createJsonResponse(body: unknown, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as unknown as Response
}

function readErrorCode(error: unknown): number | undefined {
  if (!(error instanceof HttpException)) return undefined

  const response = error.getResponse()

  return typeof response === 'object' && response !== null && 'code' in response
    ? (response as { code?: number }).code
    : undefined
}

describe('loadCaptchaConfig', () => {
  const original = { ...process.env }

  beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key]
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = original[key]

      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('读取应用编号、密钥与接口域名并去掉末尾斜杠', () => {
    process.env['CAPTCHA_APP_ID'] = ' hv0123456789abcdef '
    process.env['CAPTCHA_KEY'] = 'secret'
    process.env['CAPTCHA_API_BASE'] = 'https://captcha.example.com/'

    expect(loadCaptchaConfig()).toEqual({
      apiBase: 'https://captcha.example.com',
      appId: 'hv0123456789abcdef',
      appSecret: 'secret',
      timeoutMs: 5000,
    })
  })

  it('未配置接口域名时使用默认值', () => {
    process.env['CAPTCHA_APP_ID'] = 'hv0123456789abcdef'
    process.env['CAPTCHA_KEY'] = 'secret'

    expect(loadCaptchaConfig().apiBase).toBe('https://hv-api.captcha.1yidc.com')
  })

  it('兼容 APP_ID 与 CAPTCHA_APP_SECRET 变量名', () => {
    process.env['APP_ID'] = 'hv0123456789abcdef'
    process.env['CAPTCHA_APP_SECRET'] = 'secret'

    expect(loadCaptchaConfig().appId).toBe('hv0123456789abcdef')
  })

  it('缺少应用编号或密钥时抛配置错误', () => {
    expect(() => loadCaptchaConfig()).toThrow(CaptchaConfigError)

    process.env['CAPTCHA_APP_ID'] = 'hv0123456789abcdef'
    expect(() => loadCaptchaConfig()).toThrow(CaptchaConfigError)
  })

  it('接口域名必须是 HTTPS', () => {
    process.env['CAPTCHA_APP_ID'] = 'hv0123456789abcdef'
    process.env['CAPTCHA_KEY'] = 'secret'
    process.env['CAPTCHA_API_BASE'] = 'http://captcha.example.com'

    expect(() => loadCaptchaConfig()).toThrow(CaptchaConfigError)
  })
})

describe('CaptchaService', () => {
  const original: Partial<Record<EnvKey, string | undefined>> = {}
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      original[key] = process.env[key]
      delete process.env[key]
    }

    process.env['CAPTCHA_APP_ID'] = 'hv0123456789abcdef'
    process.env['CAPTCHA_KEY'] = 'secret'
    process.env['CAPTCHA_API_BASE'] = 'https://captcha.example.com'

    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()

    for (const key of ENV_KEYS) {
      const value = original[key]

      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('票据为空时直接拒绝且不请求核验接口', async () => {
    const service = new CaptchaService()

    await expect(service.verifyTicket('   ')).rejects.toBeInstanceOf(BadRequestException)
    await expect(service.verifyTicket(undefined)).rejects.toMatchObject({
      response: expect.objectContaining({ code: CAPTCHA_ERROR_CODE.INVALID }),
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('核验通过时按文档提交应用编号、密钥与票据', async () => {
    fetchMock.mockResolvedValue(
      createJsonResponse({
        code: 69300,
        message: '操作成功',
        data: { success: true, kind: 'slider', risk: 'low' },
      }),
    )

    const service = new CaptchaService()

    await expect(service.verifyTicket(' ticket-1 ')).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledWith(
      'https://captcha.example.com/hv/v1/siteverify',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: 'hv0123456789abcdef',
          app_secret: 'secret',
          ticket: 'ticket-1',
        }),
      }),
    )
  })

  it('核验结果为未通过时返回 40020', async () => {
    fetchMock.mockResolvedValue(
      createJsonResponse({
        code: 69300,
        data: { success: false, error: 'timeout-or-duplicate' },
      }),
    )

    const service = new CaptchaService()

    try {
      await service.verifyTicket('ticket-1')
      expect.unreachable('应当拒绝')
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException)
      expect(readErrorCode(error)).toBe(CAPTCHA_ERROR_CODE.INVALID)
    }
  })

  it('应用编号或密钥错误（HTTP 401）视为服务不可用', async () => {
    fetchMock.mockResolvedValue(createJsonResponse({ code: 69303 }, 401))

    const service = new CaptchaService()

    try {
      await service.verifyTicket('ticket-1')
      expect.unreachable('应当拒绝')
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException)
      expect(readErrorCode(error)).toBe(CAPTCHA_ERROR_CODE.UNAVAILABLE)
    }
  })

  it('核验接口业务码异常时视为服务不可用', async () => {
    fetchMock.mockResolvedValue(createJsonResponse({ code: 69305, message: '服务不可用' }))

    const service = new CaptchaService()

    await expect(service.verifyTicket('ticket-1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: CAPTCHA_ERROR_CODE.UNAVAILABLE }),
    })
  })

  it('同一 IP 连续失败过多时返回 429', async () => {
    fetchMock.mockResolvedValue(createJsonResponse({ code: 69316, message: '失败次数过多' }))

    const service = new CaptchaService()

    await expect(service.verifyTicket('ticket-1')).rejects.toMatchObject({ status: 429 })
  })

  it('网络异常或超时时拒绝并返回 50301', async () => {
    fetchMock.mockRejectedValue(new Error('fetch failed'))

    const service = new CaptchaService()

    try {
      await service.verifyTicket('ticket-1')
      expect.unreachable('应当拒绝')
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException)
      expect(readErrorCode(error)).toBe(CAPTCHA_ERROR_CODE.UNAVAILABLE)
    }
  })

  it('缺少服务端配置时拒绝并返回 50301', async () => {
    delete process.env['CAPTCHA_APP_ID']

    const service = new CaptchaService()

    await expect(service.verifyTicket('ticket-1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: CAPTCHA_ERROR_CODE.UNAVAILABLE }),
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
