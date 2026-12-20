import { z } from 'zod'

import { hvTicketSchema } from '../../../common/schemas/hv-ticket.schema.js'

/** 验证码固定六位数字，字符串形式以保留前导零 */
export const EMAIL_CODE_PATTERN = /^\d{6}$/

/**
 * 统一规范化邮箱：去除首尾空格、转小写、限制长度后做格式校验。
 *
 * 注意：先 trim/lowercase 再 pipe 到 z.email()，避免带空格的合法邮箱被误判。
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(191, '邮箱长度不能超过 191 个字符')
  .pipe(z.email('邮箱格式不正确'))

/**
 * 真实姓名。
 *
 * 毕设系统统一使用真名，不使用昵称或显示名：
 * 允许中文、英文、间隔号与空格，2-50 个字符。
 */
export const realNameSchema = z
  .string()
  .trim()
  .min(2, '真实姓名至少 2 个字符')
  .max(50, '真实姓名最多 50 个字符')
  .regex(/^[\u4e00-\u9fa5A-Za-z·\s]+$/, '真实姓名只能包含中文、英文字母、间隔号或空格')

/**
 * 学生注册 Schema
 *
 * 密码不做 trim，避免改变用户实际密码。
 * confirmPassword 必须与 password 一致，由 superRefine 做跨字段校验。
 * emailCode 只做格式校验，真正的有效性校验必须在后端 Redis 中完成。
 */
export const registerSchema = z
  .object({
    realName: realNameSchema,
    email: emailSchema,
    emailCode: z.string().trim().regex(EMAIL_CODE_PATTERN, '邮箱验证码必须是 6 位数字'),
    password: z.string().min(8, '密码至少 8 位').max(128, '密码最多 128 位'),
    confirmPassword: z.string().min(1, '请再次输入密码'),
    /**
     * 学校花名册绑定信息。两者必须同时提供：
     * 只有学号和姓名不足以证明身份，必须携带一次性绑定码。
     */
    studentNo: z.string().trim().min(1).max(32).optional(),
    bindingCode: z.string().trim().min(6).max(64).optional(),
    /** 行为验证码一次性票据 */
    hvTicket: hvTicketSchema,
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.confirmPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: '两次输入的密码不一致',
      })
    }

    if ((data.studentNo === undefined) !== (data.bindingCode === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['bindingCode'],
        message: '学号与绑定码必须同时提供',
      })
    }
  })

export type RegisterInput = z.infer<typeof registerSchema>
