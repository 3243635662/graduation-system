import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import OrganizationDisableDialog from '../disable-dialog.vue'

const node: OrganizationFlatNode = {
  id: 'major-1',
  name: '软件工程',
  code: 'SE',
  type: 'MAJOR',
  status: 'ACTIVE',
  sortOrder: 0,
  gradeYear: null,
  parentId: 'dept-1',
  depth: 2,
  path: '计算机学院 / 软件工程',
  pathIds: ['dept-1', 'major-1'],
  childCount: 2,
}

async function mountDialog(props: { blockedReason?: string } = {}) {
  const wrapper = mount(OrganizationDisableDialog, {
    attachTo: document.body,
    props: {
      open: true,
      node,
      submitting: false,
      blockedReason: props.blockedReason ?? '',
    },
  })

  await nextTick()
  await nextTick()

  return wrapper
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('OrganizationDisableDialog', () => {
  it('确认阶段展示对象名称与类型', async () => {
    const wrapper = await mountDialog()

    expect(document.body.textContent).toContain('停用「软件工程」？')
    expect(document.body.textContent).toContain('专业')
    expect(document.body.textContent).toContain('确认停用')

    wrapper.unmount()
  })

  it('点击确认会派发 confirm 事件', async () => {
    const wrapper = await mountDialog()

    const confirm = Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('确认停用'),
    )

    confirm?.click()
    await nextTick()

    expect(wrapper.emitted('confirm')).toHaveLength(1)

    wrapper.unmount()
  })

  it('被阻止时展示后端原因并隐藏确认按钮', async () => {
    const wrapper = await mountDialog({ blockedReason: '存在 2 个启用状态的下级组织' })

    expect(document.body.textContent).toContain('无法停用该组织')
    expect(document.body.textContent).toContain('存在 2 个启用状态的下级组织')
    expect(document.body.textContent).not.toContain('确认停用')
    expect(document.body.textContent).toContain('知道了')

    wrapper.unmount()
  })
})
