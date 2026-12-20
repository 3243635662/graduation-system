/** 壹云数据行为验证码默认接口域名（控制台显示的接入地址不同时，用 CAPTCHA_API_BASE 覆盖） */
export const DEFAULT_CAPTCHA_API_BASE = 'https://hv-api.captcha.1yidc.com'

/** 核验接口成功业务码 */
export const CAPTCHA_SUCCESS_CODE = 69300

/** 行为验证码核验配置（全部来自环境变量） */
export interface CaptchaConfig {
  /** 接口域名，例如 https://hv-api.captcha.1yidc.com */
  apiBase: string
  /** 应用编号（AppId，与前端 APP_ID 一致） */
  appId: string
  /** 应用密钥（AppSecret，只能放在服务端） */
  appSecret: string
  /** 核验请求超时（毫秒） */
  timeoutMs: number
}

export class CaptchaConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CaptchaConfigError'
  }
}

function parseTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 5000

  const value = Number(raw.trim())

  if (!Number.isInteger(value) || value < 1000 || value > 30000) {
    throw new CaptchaConfigError('CAPTCHA_TIMEOUT_MS 取值非法：必须是 1000～30000 之间的整数')
  }

  return value
}

/**
 * 读取并校验行为验证码配置。
 *
 * 应用编号优先读取 CAPTCHA_APP_ID，兼容 APP_ID；
 * 应用密钥优先读取 CAPTCHA_KEY，兼容 CAPTCHA_APP_SECRET。
 */
export function loadCaptchaConfig(env: NodeJS.ProcessEnv = process.env): CaptchaConfig {
  const appId = env['CAPTCHA_APP_ID']?.trim() || env['APP_ID']?.trim() || ''
  const appSecret = env['CAPTCHA_KEY']?.trim() || env['CAPTCHA_APP_SECRET']?.trim() || ''

  if (!appId) {
    throw new CaptchaConfigError('缺少 CAPTCHA_APP_ID 环境变量')
  }

  if (!appSecret) {
    throw new CaptchaConfigError('缺少 CAPTCHA_KEY 环境变量')
  }

  const apiBase = (env['CAPTCHA_API_BASE']?.trim() || DEFAULT_CAPTCHA_API_BASE).replace(/\/+$/, '')

  if (!apiBase.startsWith('https://')) {
    throw new CaptchaConfigError('CAPTCHA_API_BASE 必须以 https:// 开头')
  }

  return {
    apiBase,
    appId,
    appSecret,
    timeoutMs: parseTimeout(env['CAPTCHA_TIMEOUT_MS']),
  }
}
