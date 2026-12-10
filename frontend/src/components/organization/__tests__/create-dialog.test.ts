import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import OrganizationCreateDialog from '../create-dialog.vue'

const parent: OrganizationFlatNode = {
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

async function mountDialog(type: 'DEPARTMENT' | 'MAJOR' | 'CLASS') {
  const wrapper = mount(OrganizationCreateDialog, {
    attachTo: document.body,
    props: { open: true, parent, type, submitting: false },
  })

  // DialogContent 通过 Teleport 渲染到 body，需要等待一次渲染
  await nextTick()
  await nextTick()

  return wrapper
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('OrganizationCreateDialog - 班级入学年份', () => {
  it('创建班级时展示入学年份输入框', async () => {
    const wrapper = await mountDialog('CLASS')

    expect(document.body.textContent).toContain('入学年份（届别）')
    expect(document.querySelector('#new-org-grade-year')).not.toBeNull()

    wrapper.unmount()
  })

  it('创建专业时不展示入学年份输入框', async () => {
    const wrapper = await mountDialog('MAJOR')

    expect(document.body.textContent).not.toContain('入学年份（届别）')
    expect(document.querySelector('#new-org-grade-year')).toBeNull()

    wrapper.unmount()
  })
})
