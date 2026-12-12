import { createHmac, randomBytes } from 'node:crypto'

/**
 * 一次性学生身份绑定码的不可逆摘要。
 *
 * 绑定码由学校发放，服务端只保存 HMAC-SHA256，不保存明文；
 * 独立环境变量优先，未配置时复用邮箱验证码的 pepper（生产环境必须已配置 OTP_PEPPER）。
 */
/**
 * 生成一次性绑定码明文。
 *
 * 使用密码学随机源，避免可枚举；服务端只保存其哈希，明文仅在生成接口返回一次。
 */
export function generateBindingCode(): string {
  return randomBytes(12).toString('base64url')
}

export function hashBindingCode(code: string): string {
  const pepper =
    process.env['STUDENT_BINDING_CODE_PEPPER']?.trim() || process.env['OTP_PEPPER']?.trim() || ''

  return createHmac('sha256', pepper || 'student-binding-code-dev-pepper')
    .update(code.trim())
    .digest('hex')
}
