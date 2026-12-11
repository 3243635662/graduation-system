import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { lazyFieldError } from '../lazy-field-error'

const schema = z.string().regex(/^[\u4e00-\u9fa5A-Za-z·\s]+$/, '格式错误')
const translate = (message: string) => message

describe('lazyFieldError', () => {
  it('聚焦后仅失焦、没有改动内容时不提示', () => {
    expect(
      lazyFieldError(
        schema,
        'bad-name-1',
        { dirty: false, touched: true, submitted: false },
        translate,
      ),
    ).toBe('')
  })

  it('改动过且失焦后提示错误，改动为合法值立即清除', () => {
    expect(
      lazyFieldError(
        schema,
        'bad-name-1',
        { dirty: true, touched: true, submitted: false },
        translate,
      ),
    ).toBe('格式错误')
    expect(
      lazyFieldError(schema, '张三', { dirty: true, touched: true, submitted: false }, translate),
    ).toBe('')
  })

  it('清空内容时旧错误立即消失，即使已失焦或提交过', () => {
    expect(
      lazyFieldError(schema, '', { dirty: true, touched: true, submitted: true }, translate),
    ).toBe('')
    expect(
      lazyFieldError(schema, '   ', { dirty: true, touched: true, submitted: false }, translate),
    ).toBe('')
  })

  it('提交后即使尚未失焦也提示', () => {
    expect(
      lazyFieldError(
        schema,
        'bad-name-1',
        { dirty: true, touched: false, submitted: true },
        translate,
      ),
    ).toBe('格式错误')
  })
})
