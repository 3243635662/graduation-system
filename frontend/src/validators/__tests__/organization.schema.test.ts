import { describe, expect, it } from 'vitest'

import {
  firstIssueMessage,
  organizationCreateSchema,
  organizationUpdateSchema,
  toYearOrNull,
} from '../rbac.schema'

const baseCreate = {
  name: '软件工程 2401 班',
  code: 'SE-2401',
  type: 'CLASS' as const,
  sortOrder: '',
}

const baseUpdate = { name: '软件工程 2401 班', sortOrder: '' }

describe('organizationCreateSchema - 班级入学年份', () => {
  it('留空允许提交，并按 null 处理', () => {
    const parsed = organizationCreateSchema.safeParse({ ...baseCreate, gradeYear: '' })

    expect(parsed.success).toBe(true)
    expect(toYearOrNull(parsed.success ? parsed.data.gradeYear : '')).toBeNull()
  })

  it('2000-2100 的整数通过并转成数字', () => {
    for (const year of ['2000', '2023', '2100']) {
      const parsed = organizationCreateSchema.safeParse({ ...baseCreate, gradeYear: year })

      expect(parsed.success).toBe(true)
      expect(toYearOrNull(parsed.success ? parsed.data.gradeYear : '')).toBe(Number(year))
    }
  })

  it('小于 2000 或大于 2100 时提示范围错误', () => {
    for (const year of ['1999', '2101']) {
      const parsed = organizationCreateSchema.safeParse({ ...baseCreate, gradeYear: year })

      expect(parsed.success).toBe(false)
      expect(parsed.success ? '' : firstIssueMessage(parsed.error)).toContain('2000-2100')
    }
  })

  it('小数与非数字提示整数要求', () => {
    for (const year of ['2023.5', 'abcd', '20 23']) {
      const parsed = organizationCreateSchema.safeParse({ ...baseCreate, gradeYear: year })

      expect(parsed.success).toBe(false)
      expect(parsed.success ? '' : firstIssueMessage(parsed.error)).toBe(
        '入学年份应为 2000-2100 之间的整数',
      )
    }
  })
})

describe('organizationUpdateSchema - 班级入学年份', () => {
  it('可以提交合法年份', () => {
    const parsed = organizationUpdateSchema.safeParse({ ...baseUpdate, gradeYear: '2024' })

    expect(parsed.success).toBe(true)
  })

  it('可以提交空串表示清空', () => {
    const parsed = organizationUpdateSchema.safeParse({ ...baseUpdate, gradeYear: '' })

    expect(parsed.success).toBe(true)
  })

  it('非法年份被拒绝', () => {
    const parsed = organizationUpdateSchema.safeParse({ ...baseUpdate, gradeYear: '1800' })

    expect(parsed.success).toBe(false)
  })
})
