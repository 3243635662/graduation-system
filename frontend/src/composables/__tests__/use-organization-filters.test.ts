import type { OrganizationNode } from '@/services/types/rbac.type'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

import { useOrganizationFilters } from '../use-organization-filters'

type FiltersApi = ReturnType<typeof useOrganizationFilters>

function node(
  id: string,
  name: string,
  code: string,
  type: OrganizationNode['type'],
  parentId: string | null,
  children: OrganizationNode[] = [],
  status: OrganizationNode['status'] = 'ACTIVE',
  gradeYear: number | null = null,
): OrganizationNode {
  return { id, name, code, type, parentId, children, status, sortOrder: 0, gradeYear }
}

const se2301 = node('se2301', '软件工程 2301 班', 'SE-2301', 'CLASS', 'se', [], 'ACTIVE', 2023)
const se2302 = node('se2302', '软件工程 2302 班', 'SE-2302', 'CLASS', 'se', [], 'ACTIVE', 2023)
const cse2301 = node('cse2301', '计科 2301 班', 'CSE-2301', 'CLASS', 'cse', [], 'DISABLED', null)
const se = node('se', '软件工程', 'SE', 'MAJOR', 'cs', [se2301, se2302])
const cse = node('cse', '计算机科学与技术', 'CSE', 'MAJOR', 'cs', [cse2301])
const cs = node('cs', '计算机学院', 'CS', 'DEPARTMENT', 'school', [se, cse])
const school = node('school', '示范大学', 'SCHOOL-ROOT', 'SCHOOL', null, [cs])

function setupFilters(initial: OrganizationNode[] = [school]) {
  const tree = ref(initial)
  let api!: FiltersApi

  const Harness = defineComponent({
    setup() {
      api = useOrganizationFilters(tree)

      return () => h('div')
    },
  })

  const wrapper = mount(Harness)

  return { tree, api, wrapper }
}

describe('useOrganizationFilters - 年级筛选', () => {
  it('年级选项只由已授权树的班级年份派生，不补齐固定年份', () => {
    const { tree, api, wrapper } = setupFilters()

    expect(api.gradeYearOptions.value).toEqual([2023])

    tree.value = [
      node('x', '某班', 'X-2030', 'CLASS', null, [], 'ACTIVE', 2030),
      node('y', '某班 2', 'Y-2029', 'CLASS', null, [], 'ACTIVE', 2029),
    ]

    expect(api.gradeYearOptions.value).toEqual([2029, 2030])

    wrapper.unmount()
  })

  it('默认展示全部年份，不改变命中数量', () => {
    const { api, wrapper } = setupFilters()

    expect(api.gradeYearFilter.value).toBe('ALL')
    expect(api.matchedCount.value).toBe(7)

    wrapper.unmount()
  })

  it('按具体年份筛选只命中对应班级', async () => {
    const { api, wrapper } = setupFilters()

    api.handleGradeYearFilter('2023')
    await nextTick()

    expect(api.gradeYearFilter.value).toBe(2023)
    expect(api.matchedIds.value).toEqual(new Set(['se2301', 'se2302']))
    expect(api.matchedCount.value).toBe(2)

    wrapper.unmount()
  })

  it('「未设置」只命中没有年份的班级', async () => {
    const { api, wrapper } = setupFilters()

    api.handleGradeYearFilter('UNSET')
    await nextTick()

    expect(api.matchedIds.value).toEqual(new Set(['cse2301']))
    expect(api.matchedCount.value).toBe(1)

    wrapper.unmount()
  })

  it('非法值回落到全部年份', async () => {
    const { api, wrapper } = setupFilters()

    api.handleGradeYearFilter('abc')
    await nextTick()

    expect(api.gradeYearFilter.value).toBe('ALL')

    wrapper.unmount()
  })

  it('重置筛选会同时清空年级与页码', async () => {
    const { api, wrapper } = setupFilters()

    api.handleGradeYearFilter('2023')
    api.page.value = 2
    await nextTick()

    api.resetFilters()
    await nextTick()

    expect(api.gradeYearFilter.value).toBe('ALL')
    expect(api.page.value).toBe(1)
    expect(api.matchedCount.value).toBe(7)

    wrapper.unmount()
  })

  it('年级筛选变化会回到第 1 页', async () => {
    const { api, wrapper } = setupFilters()

    api.page.value = 2
    api.handleGradeYearFilter('2023')
    await nextTick()

    expect(api.page.value).toBe(1)

    wrapper.unmount()
  })
})

describe('useOrganizationFilters - 既有筛选不回归', () => {
  it('关键词搜索仍保留祖先链', async () => {
    const { api, wrapper } = setupFilters()

    api.keyword.value = 'CSE-2301'
    await nextTick()

    expect(api.matchedIds.value).toEqual(new Set(['cse2301']))
    expect(api.treeRows.value.map((row) => row.id)).toEqual(['school', 'cs', 'cse', 'cse2301'])

    wrapper.unmount()
  })

  it('状态筛选为启用时剪掉停用子树', async () => {
    const { api, wrapper } = setupFilters()

    api.handleStatusFilter('ACTIVE')
    await nextTick()

    expect(api.matchedIds.value.has('cse2301')).toBe(false)
    // 停用班级被剪掉，但其启用的父级专业仍然保留
    expect(api.matchedIds.value.has('cse')).toBe(true)
    expect(api.matchedCount.value).toBe(6)

    wrapper.unmount()
  })

  it('年级与状态筛选项都会计入「有筛选条件」', async () => {
    const { api, wrapper } = setupFilters()

    expect(api.hasActiveFilters.value).toBe(false)

    api.handleGradeYearFilter('2023')
    await nextTick()

    expect(api.hasActiveFilters.value).toBe(true)

    wrapper.unmount()
  })
})
