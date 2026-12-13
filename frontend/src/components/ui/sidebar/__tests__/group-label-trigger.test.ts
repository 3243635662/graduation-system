import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'

import { SidebarGroup, SidebarGroupLabel } from '../index'

/**
 * 验证 shadcn 标准组合：SidebarGroupLabel as-child 包 CollapsibleTrigger。
 * 分组标题必须拿到 flex / items-center / text-xs 等布局类，
 * 否则图标会竖排在文字上方（曾因把 as-child 写反而回归过）。
 */
const Harness = defineComponent({
  setup() {
    return () =>
      h(Collapsible, { defaultOpen: true }, () => [
        h(SidebarGroup, null, () => [
          h(SidebarGroupLabel, { asChild: true }, () => [
            h(CollapsibleTrigger, { class: 'w-full cursor-pointer gap-2' }, () => [
              h('span', { class: 'icon' }, 'I'),
              h('span', null, 'Title'),
            ]),
          ]),
          h(CollapsibleContent, null, () => h('div', null, 'content')),
        ]),
      ])
  },
})

describe('SidebarGroupLabel + CollapsibleTrigger', () => {
  it('标题作为触发器时保留 flex 横向布局类', () => {
    const wrapper = mount(Harness)
    const trigger = wrapper.find('[data-slot="collapsible-trigger"]')

    const button = wrapper.find('button[data-slot="sidebar-group-label"]')

    expect(button.exists()).toBe(true)
    expect(trigger.exists()).toBe(false)

    const classes = button.classes()

    expect(classes).toContain('flex')
    expect(classes).toContain('items-center')
    expect(classes).toContain('text-xs')
    expect(classes).toContain('gap-2')
    expect(classes).not.toContain('flex-col')
  })
})
