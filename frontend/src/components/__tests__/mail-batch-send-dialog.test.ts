import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import MailBatchSendDialog from '../mail-batch-send-dialog.vue'

describe('MailBatchSendDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('点击发送按钮时兼容 Button 组件 ref，正常触发 send 并按真实响应推进倒计时', async () => {
    const wrapper = mount(MailBatchSendDialog, {
      attachTo: document.body,
      props: {
        open: true,
        sending: false,
        result: null,
        cooldown: 3,
        sendLabel: '发送激活码',
      },
    })

    await nextTick()
    await nextTick()

    const buttons = () => Array.from(document.body.querySelectorAll('button'))
    const sendBtn = buttons().find((btn) => btn.textContent?.includes('发送激活码'))
    expect(sendBtn).toBeTruthy()

    sendBtn!.click()
    await nextTick()

    expect(wrapper.emitted('send')).toHaveLength(1)
    expect(document.body.textContent).toContain('正在发送邮件')

    // 模拟父级开始请求并完成
    await wrapper.setProps({ sending: true })
    await wrapper.setProps({
      sending: false,
      result: { total: 1, sent: 1, failed: 0 },
    })
    await nextTick()

    expect(document.body.textContent).toContain('发送完成')
    expect(document.body.textContent).toContain('3 秒后重发')

    const resendBtnBefore = buttons().find((btn) => btn.textContent?.includes('3 秒后重发'))
    expect(resendBtnBefore?.hasAttribute('disabled')).toBe(true)

    vi.advanceTimersByTime(3000)
    await nextTick()

    const resendBtnAfter = buttons().find((btn) => btn.textContent?.includes('重新发送'))
    expect(resendBtnAfter?.hasAttribute('disabled')).toBe(false)
    wrapper.unmount()
  })
})
