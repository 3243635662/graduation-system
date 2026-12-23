import { escapeHtml } from './register-code.template.js'

export interface PersonnelActivationTemplateOptions {
  code: string
  employeeNo: string
  appName: string
  displayName?: string | null
}

export function renderPersonnelActivationEmail(options: PersonnelActivationTemplateOptions): {
  subject: string
  html: string
  text: string
} {
  const appName = escapeHtml(options.appName)
  const name = options.displayName ? escapeHtml(options.displayName) : ''
  const employeeNo = escapeHtml(options.employeeNo)
  const code = escapeHtml(options.code)
  const greeting = name ? `${name}，你好：` : '你好：'
  const subject = `${options.appName} - 教职工账号激活码`
  const text = [
    greeting,
    '',
    `工号 ${options.employeeNo} 的教职工账号激活码：${options.code}`,
    '请在账号激活页面填写本人邮箱、工号和激活码，并设置个人密码。',
    '该激活码一次性有效，激活成功后立即失效，请勿转发给他人。',
    '',
    '如果这不是你本人的操作，请忽略本邮件。',
    '此邮件由系统自动发送，请勿直接回复。',
  ].join('\n')
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:32px 12px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#111827"><main style="max-width:520px;margin:auto;padding:28px 32px;background:#fff;border:1px solid #e5e7eb;border-radius:12px"><p style="font-size:13px;letter-spacing:2px;color:#6b7280">${appName}</p><h1 style="font-size:20px">教职工账号激活码</h1><p>${greeting}</p><p>工号 <strong>${employeeNo}</strong> 的账号激活码如下：</p><p style="padding:16px;text-align:center;background:#f3f4f6;border-radius:10px;font:600 22px monospace;letter-spacing:2px">${code}</p><p style="font-size:13px;color:#6b7280">激活码一次性有效，激活成功后立即失效，请勿转发给他人。如果这不是你本人的操作，请忽略本邮件。</p><hr style="border:0;border-top:1px solid #e5e7eb" /><p style="font-size:12px;color:#9ca3af">此邮件由系统自动发送，请勿直接回复。</p></main></body></html>`
  return { subject, html, text }
}
