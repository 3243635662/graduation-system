import type { z } from 'zod'

/**
 * 字段级惰性错误解析，与登录/注册页的 lazyValidate 语义一致：
 *
 * - 校验通过 → 立即清除；
 * - 清空内容 → 立即清除旧错误（必填交给整表提交提示）；
 * - 未提交过时，必须「改动过」且「失焦过」才提示；
 * - 仅聚焦后点空白处（dirty=false）不会提示。
 */
export interface FieldVisibility {
  dirty: boolean
  touched: boolean
  submitted: boolean
}

export function lazyFieldError(
  schema: z.ZodType,
  value: string,
  visibility: FieldVisibility,
  translate: (message: string) => string,
): string {
  const result = schema.safeParse(value)

  if (result.success) return ''
  if (value.trim() === '') return ''

  if (!visibility.submitted && (!visibility.dirty || !visibility.touched)) return ''

  return translate(result.error.issues[0]?.message ?? '')
}
