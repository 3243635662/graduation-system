import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import UserAvatar from '../user-avatar.vue'

describe('UserAvatar', () => {
  it('ESA 图片加载失败时仅切换一次到 EdgeOne', async () => {
    const wrapper = mount(UserAvatar, {
      props: {
        src: 'https://esaimg.cdn1.vip/i/demo.webp',
        fallback: '张三',
      },
    })

    const img = wrapper.find('img')
    expect(img.attributes('src')).toBe('https://esaimg.cdn1.vip/i/demo.webp')

    await img.trigger('error')
    expect(wrapper.find('img').attributes('src')).toBe('https://edgeoneimg.cdn1.vip/i/demo.webp')
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('EdgeOne 图片加载失败时仅切换一次到 ESA', async () => {
    const wrapper = mount(UserAvatar, {
      props: {
        src: 'https://edgeoneimg.cdn1.vip/i/demo.webp',
        fallback: '张三',
      },
    })

    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').attributes('src')).toBe('https://esaimg.cdn1.vip/i/demo.webp')
  })

  it('双 CDN 都失败后显示默认首字头像且不无限循环', async () => {
    const wrapper = mount(UserAvatar, {
      props: {
        src: 'https://esaimg.cdn1.vip/i/demo.webp',
        fallback: '张三',
      },
    })

    // 第一次失败：切到 EdgeOne
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').attributes('src')).toBe('https://edgeoneimg.cdn1.vip/i/demo.webp')

    // 第二次失败：显示 fallback，不再渲染 img，不触发第三次切换
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toContain('张三')
    expect(wrapper.emitted('error')).toHaveLength(1)
  })
})
