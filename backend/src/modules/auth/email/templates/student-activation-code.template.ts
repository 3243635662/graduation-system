import { escapeHtml } from './register-code.template.js'

export interface StudentActivationTemplateOptions {
  code: string
  studentNo: string
  appName: string
  displayName?: string | null
}

/** 学生花名册激活码邮件；激活码一次性有效，不写日志 */
export function renderStudentActivationEmail(options: StudentActivationTemplateOptions): {
  subject: string
  html: string
  text: string
} {
  const safeAppName = escapeHtml(options.appName)
  const safeName = options.displayName ? escapeHtml(options.displayName) : ''
  const safeStudentNo = escapeHtml(options.studentNo)
  const safeCode = escapeHtml(options.code)
  const greeting = safeName ? `${safeName}，你好：` : '你好：'
  const subject = `${options.appName} - 学生账号激活码`

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f5f7;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#ffffff;border-radius:12px;border:1px solid #e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
          <tr><td style="padding:28px 32px 8px 32px;">
            <div style="font-size:13px;letter-spacing:2px;color:#6b7280;text-transform:uppercase;">${safeAppName}</div>
            <h1 style="margin:12px 0 0 0;font-size:20px;line-height:1.4;color:#111827;font-weight:600;">学生账号激活码</h1>
          </td></tr>
          <tr><td style="padding:8px 32px 0 32px;font-size:14px;line-height:1.7;color:#374151;">
            <p style="margin:12px 0 0 0;">${greeting}</p>
            <p style="margin:8px 0 0 0;">学号 <strong>${safeStudentNo}</strong> 的账号激活码如下，请在注册时使用本邮箱并与学号、激活码一起填写：</p>
          </td></tr>
          <tr><td align="center" style="padding:24px 32px;">
            <div style="display:inline-block;padding:14px 26px;background-color:#f3f4f6;border:1px solid #e5e7eb;border-radius:10px;font-family:'SFMono-Regular',Consolas,'Courier New',monospace;font-size:22px;letter-spacing:2px;color:#111827;font-weight:600;">${safeCode}</div>
          </td></tr>
          <tr><td style="padding:0 32px;font-size:13px;color:#6b7280;line-height:1.6;">
            <p style="margin:0;">该激活码一次性有效，注册成功后立即失效，请勿转发给他人。</p>
            <p style="margin:8px 0 0 0;">如果这不是你本人的操作，请忽略本邮件。</p>
          </td></tr>
          <tr><td style="padding:24px 32px 28px 32px;">
            <div style="border-top:1px solid #e5e7eb;padding-top:16px;font-size:12px;line-height:1.6;color:#9ca3af;">
              此邮件由系统自动发送，请勿直接回复。
            </div>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`

  const text = [
    greeting,
    '',
    `学号 ${options.studentNo} 的学生账号激活码：${options.code}`,
    '请在注册时使用本邮箱并与学号、激活码一起填写。',
    '该激活码一次性有效，注册成功后立即失效，请勿转发给他人。',
    '',
    '如果这不是你本人的操作，请忽略本邮件。',
    '此邮件由系统自动发送，请勿直接回复。',
  ].join('\n')

  return { subject, html, text }
}
