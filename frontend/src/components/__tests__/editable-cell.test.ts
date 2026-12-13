import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import EditableCell from '../editable-cell.vue'

describe('EditableCell', () => {
  it('提交失焦时的改动', async () => {
    const wrapper = mount(EditableCell, { props: { modelValue: 'T001' } })

    await wrapper.get('input').setValue('T002')
    await wrapper.get('input').trigger('blur')

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['T002'])
  })

  it('Enter 提交，Escape 放弃改动', async () => {
    const wrapper = mount(EditableCell, { props: { modelValue: 'T001' } })
    const input = wrapper.get('input')

    await input.setValue('T002')
    await input.trigger('keydown.enter')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['T002'])

    await input.setValue('T003')
    await input.trigger('keydown.esc')
    await input.trigger('blur')
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
  })

  it('值为 null 时展示空字符串', () => {
    const wrapper = mount(EditableCell, { props: { modelValue: null } })

    expect(wrapper.get('input').element.value).toBe('')
  })
})
