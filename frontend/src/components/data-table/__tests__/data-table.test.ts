import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import DataTable from '../data-table.vue'
import type { DataTableColumn } from '../types'

interface Row {
  id: string
  name: string
  status: string
}

const columns: DataTableColumn[] = [
  { key: 'name', title: '姓名' },
  { key: 'status', title: '状态' },
]

const rows: Row[] = [
  { id: '1', name: '张三', status: 'ACTIVE' },
  { id: '2', name: '李四', status: 'DISABLED' },
]

describe('DataTable', () => {
  it('渲染表头与行数据', () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows, total: 0 },
    })

    expect(wrapper.text()).toContain('姓名')
    expect(wrapper.text()).toContain('张三')
    expect(wrapper.text()).toContain('DISABLED')
  })

  it('支持 #cell-<key> 自定义单元格', () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows, total: 0 },
      slots: {
        'cell-name': '<span class="custom-cell">自定义姓名</span>',
      },
    })

    expect(wrapper.findAll('.custom-cell')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('张三')
  })

  it('无数据时展示空态', () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [], total: 0, emptyTitle: '没有匹配的账号' },
    })

    expect(wrapper.text()).toContain('没有匹配的账号')
  })

  it('快速完成的请求不显示骨架，并保留已有数据', async () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows, total: 2, loading: true },
    })

    // 延迟窗口内仍显示旧数据，不出现空态或骨架闪烁
    expect(wrapper.text()).toContain('张三')
    expect(wrapper.text()).not.toContain('没有匹配')

    await wrapper.setProps({ loading: false })
    expect(wrapper.text()).toContain('张三')
  })

  it('慢请求超过延迟窗口才显示骨架', async () => {
    vi.useFakeTimers()

    try {
      const wrapper = mount(DataTable, {
        props: { columns, rows, total: 2, loading: true },
      })

      vi.advanceTimersByTime(200)
      await nextTick()

      expect(wrapper.text()).not.toContain('张三')
      expect(wrapper.findAll('.animate-pulse').length).toBeGreaterThan(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('请求失败时展示错误信息', () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows: [], total: 0, error: '没有访问该组织范围用户的权限' },
    })

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).toContain('没有访问该组织范围用户的权限')
  })

  it('点击行时派发 row-click', async () => {
    const wrapper = mount(DataTable, {
      props: { columns, rows, total: 0, clickable: true },
    })

    await wrapper.findAll('tbody tr')[1].trigger('click')

    expect(wrapper.emitted('row-click')?.[0]).toEqual([rows[1]])
  })
})
