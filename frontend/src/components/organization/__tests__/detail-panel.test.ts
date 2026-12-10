import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import OrganizationDetailPanel from '../detail-panel.vue'

function flat(
  partial: Partial<OrganizationFlatNode> &
    Pick<OrganizationFlatNode, 'id' | 'name' | 'code' | 'type'>,
): OrganizationFlatNode {
  return {
    status: 'ACTIVE',
    sortOrder: 0,
    gradeYear: null,
    parentId: 'major-1',
    depth: 3,
    path: partial.name,
    pathIds: [partial.id],
    childCount: 0,
    ...partial,
  }
}

const props = {
  pathNodes: [] as OrganizationFlatNode[],
  parentName: '软件工程',
  submitting: false,
  canCreateChild: false,
}

describe('OrganizationDetailPanel - 班级入学年份', () => {
  it('班级展示入学年份字段与当前值', () => {
    const wrapper = mount(OrganizationDetailPanel, {
      props: {
        ...props,
        node: flat({
          id: 'c1',
          name: '软件工程 2301 班',
          code: 'SE-2301',
          type: 'CLASS',
          gradeYear: 2023,
        }),
      },
    })

    expect(wrapper.text()).toContain('入学年份（届别）')
    expect(wrapper.find('#org-grade-year').exists()).toBe(true)
    expect((wrapper.find('#org-grade-year').element as HTMLInputElement).value).toBe('2023')
  })

  it('班级未设置时详情展示「未设置」', () => {
    const wrapper = mount(OrganizationDetailPanel, {
      props: {
        ...props,
        node: flat({ id: 'c2', name: '软件工程 2401 班', code: 'SE-2401', type: 'CLASS' }),
      },
    })

    expect(wrapper.text()).toContain('入学年份')
    expect(wrapper.text()).toContain('未设置')
    expect((wrapper.find('#org-grade-year').element as HTMLInputElement).value).toBe('')
  })

  it('非班级节点不展示该字段与详情行', () => {
    const wrapper = mount(OrganizationDetailPanel, {
      props: {
        ...props,
        node: flat({ id: 'm1', name: '软件工程', code: 'SE', type: 'MAJOR' }),
      },
    })

    expect(wrapper.text()).not.toContain('入学年份（届别）')
    expect(wrapper.text()).not.toContain('未设置')
    expect(wrapper.find('#org-grade-year').exists()).toBe(false)
  })

  it('保存时把入学年份随名称一起派发', async () => {
    const wrapper = mount(OrganizationDetailPanel, {
      props: {
        ...props,
        node: flat({
          id: 'c3',
          name: '软件工程 2302 班',
          code: 'SE-2302',
          type: 'CLASS',
          gradeYear: 2023,
        }),
      },
    })

    await wrapper.find('#org-grade-year').setValue('2025')

    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('保存修改'))

    expect(saveButton).toBeTruthy()
    await saveButton?.trigger('click')

    expect(wrapper.emitted('save')?.[0]).toEqual([
      { name: '软件工程 2302 班', sortOrder: '0', gradeYear: '2025' },
    ])
  })

  it('清空输入后保存时派发空串（页面据此提交 null）', async () => {
    const wrapper = mount(OrganizationDetailPanel, {
      props: {
        ...props,
        node: flat({
          id: 'c4',
          name: '软件工程 2303 班',
          code: 'SE-2303',
          type: 'CLASS',
          gradeYear: 2024,
        }),
      },
    })

    await wrapper.find('#org-grade-year').setValue('')

    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('保存修改'))

    await saveButton?.trigger('click')

    expect(wrapper.emitted('save')?.[0]).toEqual([
      { name: '软件工程 2303 班', sortOrder: '0', gradeYear: '' },
    ])
  })
})
