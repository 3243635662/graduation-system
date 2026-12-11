import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import DateTimeField from '../date-time-field.vue'

describe('DateTimeField', () => {
  it('未选择时显示占位文案', () => {
    const wrapper = mount(DateTimeField, { props: { modelValue: null } })

    expect(wrapper.text()).toContain('选择日期时间')
  })

  it('按 ISO 值显示本地日期时间', () => {
    const iso = new Date(2027, 2, 14, 9, 35).toISOString()
    const wrapper = mount(DateTimeField, { props: { modelValue: iso } })

    expect(wrapper.text()).toContain('2027-03-14 09:35')
  })
})
