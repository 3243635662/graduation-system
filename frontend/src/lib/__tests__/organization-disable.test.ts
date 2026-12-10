import { describe, expect, it } from 'vitest'

import { formatDisableBlockedReason, formatDisableWarnings } from '../organization-disable'

describe('formatDisableWarnings', () => {
  it('逐条说明保留的关系数量与「不会自动撤销」', () => {
    const messages = formatDisableWarnings([
      { code: 'TEACHER_CLASS_DUTY', label: '有效班主任任职', count: 2 },
      { code: 'COUNSELOR_ASSIGNMENT', label: '有效辅导员分配', count: 1 },
    ])

    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain('有效班主任任职 2 条')
    expect(messages[0]).toContain('不会自动撤销')
    expect(messages[1]).toContain('有效辅导员分配 1 条')
  })

  it('没有警告时返回空数组', () => {
    expect(formatDisableWarnings([])).toEqual([])
  })
})

describe('formatDisableBlockedReason', () => {
  it('优先使用后端返回的具体原因', () => {
    expect(formatDisableBlockedReason(new Error('存在 3 个启用状态的下级组织'))).toBe(
      '存在 3 个启用状态的下级组织',
    )
  })

  it('空消息与非 Error 使用兜底文案', () => {
    expect(formatDisableBlockedReason(new Error('   '))).toContain('停用失败')
    expect(formatDisableBlockedReason('boom')).toContain('停用失败')
  })
})
