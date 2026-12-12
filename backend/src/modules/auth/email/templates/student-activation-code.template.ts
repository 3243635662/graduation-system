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
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
  <body style="margin:0;padding:0;background-color:#f4f5f7;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#ffffff;border-radius:12px;border:1px solid #e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
          <tr><td style="padding:28px 32px 8px 32px;">
            <div style="font-size:13px;letter-spacing:2px;color:#6b7280;">${safeAppName}</div>
            <h1 style="margin:12px 0 0 0;font-size:20px;color:#111827;">学生账号激活码</h1>
          </td></tr>
          <tr><td style="padding:8px 32px 0 32px;font-size:14px;line-height:1.7;color:#374151;">
            <p>${greeting}</p>
            <p>学号 <strong>${safeStudentNo}</strong> 的激活码如下，请在注册时与学号一起填写：</p>
          </td></tr>
          <tr><td style="padding:20px 32px;text-align:center;">
            <div style="display:inline-block;padding:12px 24px;border:1px dashed #9ca3af;border-radius:8px;font-family:ui-monospace,monospace;font-size:20px;letter-spacing:1px;color:#111827;">${safeCode}</div>
          </td></tr>
          <tr><td style="padding:0 32px 28px 32px;font-size:12px;color:#6b7280;line-height:1.6;">
            该激活码一次性有效，注册成功后立即失效。请勿转发他人。
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`

  return {
    subject,
    html,
    text: `${greeting}\n学号 ${options.studentNo} 的激活码：${options.code}\n该激活码一次性有效。`,
  }
}
