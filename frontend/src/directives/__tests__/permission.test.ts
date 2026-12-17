import { useAuthStore } from '@/stores/auth'
import type { AuthUser } from '@graduation/shared'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import { permission } from '../permission'

const baseUser: AuthUser = {
  id: 'user-1',
  email: 'user@example.com',
  phone: null,
  realName: '测试用户',
  avatarUrl: null,
  status: 'ACTIVE',
  roles: [],
  permissions: [],
}

function setPermissions(permissions: string[]): void {
  useAuthStore().setSession('token', { ...baseUser, permissions })
}

function mountButton(value: string | string[]) {
  return mount(
    {
      template: '<button v-permission="value">操作</button>',
      props: ['value'],
    },
    {
      props: { value },
      global: { directives: { permission } },
    },
  )
}

describe('v-permission', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    setPermissions([])
  })

  it('用户无该权限时隐藏元素且标记 aria-hidden', () => {
    setPermissions(['other:code'])

    const button = mountButton('target:code').find('button')

    expect(button.element.style.display).toBe('none')
    expect(button.attributes('aria-hidden')).toBe('true')
    expect(button.text()).toBe('操作')
  })

  it('权限数组任一命中即可显示', async () => {
    setPermissions(['second:code'])

    const button = mountButton(['first:code', 'second:code']).find('button')

    expect(button.element.style.display).toBe('')
    expect(button.attributes('aria-hidden')).toBeUndefined()
  })

  it('权限变化后自动恢复显示并还原 aria-hidden', async () => {
    setPermissions([])

    const wrapper = mountButton('target:code')
    const button = wrapper.find('button')

    expect(button.element.style.display).toBe('none')

    setPermissions(['target:code'])
    await nextTick()

    expect(button.element.style.display).toBe('')
    expect(button.attributes('aria-hidden')).toBeUndefined()
  })

  it('绑定值变化时重新校验权限', async () => {
    setPermissions(['first:code'])

    const wrapper = mountButton('first:code')
    const button = wrapper.find('button')

    expect(button.element.style.display).toBe('')

    await wrapper.setProps({ value: 'second:code' })

    expect(button.element.style.display).toBe('none')
    expect(button.attributes('aria-hidden')).toBe('true')
  })
})
