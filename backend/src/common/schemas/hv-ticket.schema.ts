import { z } from 'zod'

/**
 * 行为验证码一次性票据（壹云数据 hv.js 通过验证后返回）。
 *
 * 这里只限制类型与长度；缺失、过期或无效统一由 CaptchaService 返回 40020，
 * 避免与其它请求参数校验错误混在一起。
 */
export const hvTicketSchema = z.string().trim().max(4096, '人机验证票据格式不正确').optional()
