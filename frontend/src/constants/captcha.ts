import { env } from '@/utils/env'

/** 壹云数据行为验证码应用编号（写在前端 .env 的 APP_ID） */
export const CAPTCHA_APP_ID = env.APP_ID ?? ''

/** 行为验证码接口域名（默认 https://hv-api.captcha.1yidc.com，可在前端 .env 用 APP_API_BASE 覆盖） */
export const CAPTCHA_API_BASE = env.APP_API_BASE
