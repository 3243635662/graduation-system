import type { AuthUser } from '@graduation/shared'
import { describe, expect, it } from 'vitest'

import { resolveUserIdentifiers } from '../user-identifiers'

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: '11111111-2222-3333-4444-555555555555',
    email: 'user@example.com',
    phone: null,
    realName: '张三',
    avatarUrl: null,
    status: 'ACTIVE',
    roles: [],
    permissions: [],
    ...overrides,
  }
}

describe('resolveUserIdentifiers', () => {
  it('按学号 → 教师号 → 工号顺序返回', () => {
    const result = resolveUserIdentifiers(
      makeUser({ studentNo: '2024001', teacherNo: 'T001', employeeNo: 'A001' }),
    )

    expect(result.map((item) => item.label)).toEqual(['学号', '教师号', '工号'])
    expect(result.map((item) => item.value)).toEqual(['2024001', 'T001', 'A001'])
  })

  it('教师号与工号相同只显示一项', () => {
    const result = resolveUserIdentifiers(makeUser({ teacherNo: 'T001', employeeNo: 'T001' }))

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ label: '教师号 / 工号', value: 'T001' })
  })

  it('没有号码时回退到账号标识并截断展示', () => {
    const result = resolveUserIdentifiers(makeUser())

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      label: '账号标识',
      value: '11111111-2222-3333-4444-555555555555',
      displayValue: '11111111...',
    })
  })

  it('忽略空白、控制字符与超长号码', () => {
    const result = resolveUserIdentifiers(
      makeUser({
        studentNo: '   ',
        teacherNo: 'T\n001',
        employeeNo: 'X'.repeat(40),
      }),
    )

    expect(result).toHaveLength(1)
    expect(result[0]?.label).toBe('账号标识')
  })

  it('号码会 trim 后用于展示与复制', () => {
    const result = resolveUserIdentifiers(makeUser({ employeeNo: '  A2026001  ' }))

    expect(result[0]).toMatchObject({ label: '工号', value: 'A2026001', displayValue: 'A2026001' })
  })
})
