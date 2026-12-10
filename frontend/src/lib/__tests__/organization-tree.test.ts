import type { OrganizationNode } from '@/services/types/rbac.type'
import { describe, expect, it } from 'vitest'

import {
  buildGradeYearOptions,
  collectClassGradeYears,
  collectVisibleTreeRows,
  filterOrganizationTree,
  flattenOrganizationTree,
  formatGradeYear,
  paginateRows,
  splitHighlight,
} from '../organization-tree'

function node(
  id: string,
  name: string,
  code: string,
  type: OrganizationNode['type'],
  parentId: string | null,
  children: OrganizationNode[] = [],
  status: OrganizationNode['status'] = 'ACTIVE',
  sortOrder = 0,
  gradeYear: number | null = null,
): OrganizationNode {
  return { id, name, code, type, parentId, children, status, sortOrder, gradeYear }
}

const se2301 = node('se2301', '软件工程 2301 班', 'SE-2301', 'CLASS', 'se', [], 'ACTIVE', 1, 2023)
const se2302 = node('se2302', '软件工程 2302 班', 'SE-2302', 'CLASS', 'se', [], 'DISABLED', 2, 2023)
const cse2301 = node('cse2301', '计科 2301 班', 'CSE-2301', 'CLASS', 'cse', [], 'ACTIVE', 1, 2024)
const ba2301 = node('ba2301', '工商管理 2301 班', 'BA-2301', 'CLASS', 'ba', [], 'DISABLED', 1, null)

const se = node('se', '软件工程', 'SE', 'MAJOR', 'cs', [se2301, se2302], 'ACTIVE', 1)
const cse = node('cse', '计算机科学与技术', 'CSE', 'MAJOR', 'cs', [cse2301], 'ACTIVE', 2)
const ba = node('ba', '工商管理', 'BA', 'MAJOR', 'mgt', [ba2301], 'ACTIVE', 1)

const cs = node('cs', '计算机学院', 'CS', 'DEPARTMENT', 'school', [se, cse], 'ACTIVE', 1)
const mgt = node('mgt', '管理学院', 'MGT', 'DEPARTMENT', 'school', [ba], 'ACTIVE', 2)
const school = node('school', '示范大学', 'SCHOOL-ROOT', 'SCHOOL', null, [cs, mgt], 'ACTIVE', 0)

const tree = [school]

describe('flattenOrganizationTree', () => {
  it('先序扁平化并计算层级、路径与路径 ID 链', () => {
    const rows = flattenOrganizationTree(tree)

    expect(rows.map((row) => row.id)).toEqual([
      'school',
      'cs',
      'se',
      'se2301',
      'se2302',
      'cse',
      'cse2301',
      'mgt',
      'ba',
      'ba2301',
    ])

    const target = rows.find((row) => row.id === 'se2301')

    expect(target).toMatchObject({
      depth: 3,
      path: '示范大学 / 计算机学院 / 软件工程 / 软件工程 2301 班',
      pathIds: ['school', 'cs', 'se', 'se2301'],
      childCount: 0,
      gradeYear: 2023,
    })

    expect(rows.find((row) => row.id === 'ba2301')?.gradeYear).toBeNull()
    expect(rows.find((row) => row.id === 'cs')?.gradeYear).toBeNull()

    expect(rows.find((row) => row.id === 'cs')?.childCount).toBe(2)
    expect(rows.find((row) => row.id === 'school')?.depth).toBe(0)
  })

  it('空树返回空数组', () => {
    expect(flattenOrganizationTree([])).toEqual([])
  })
})

describe('filterOrganizationTree', () => {
  it('无筛选条件时返回全部节点', () => {
    const result = filterOrganizationTree(tree)

    expect(result.rows).toHaveLength(10)
    expect(result.matchedRows).toHaveLength(10)
    expect(result.rows.every((row) => row.id !== '')).toBe(true)
  })

  it('按名称搜索时保留祖先链', () => {
    const result = filterOrganizationTree(tree, { keyword: '软件工程' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se', 'se2301', 'se2302'])
    // 祖先 SCHOOL / CS 仅作为上下文保留
    expect(result.rows.map((row) => row.id)).toEqual(['school', 'cs', 'se', 'se2301', 'se2302'])
    expect(result.tree[0]?.matched).toBe(false)
    expect(result.tree[0]?.children[0]?.children[0]?.matched).toBe(true)
  })

  it('按编码搜索且大小写不敏感，支持子串匹配', () => {
    // CSE-2301 也包含 SE-2301，因此子串匹配会同时命中两个班级
    const result = filterOrganizationTree(tree, { keyword: 'se-2301' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se2301', 'cse2301'])
    expect(result.rows.map((row) => row.id)).toEqual([
      'school',
      'cs',
      'se',
      'se2301',
      'cse',
      'cse2301',
    ])

    // 输入完整编码可以唯一定位
    const unique = filterOrganizationTree(tree, { keyword: 'cse-2301' })

    expect(unique.matchedRows.map((row) => row.id)).toEqual(['cse2301'])
  })

  it('类型筛选只命中目标类型，同时保留祖先', () => {
    const result = filterOrganizationTree(tree, { type: 'MAJOR' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se', 'cse', 'ba'])
    expect(result.rows.map((row) => row.id)).toEqual(['school', 'cs', 'se', 'cse', 'mgt', 'ba'])
  })

  it('状态筛选为启用时，停用节点及其子树整体不可见', () => {
    const result = filterOrganizationTree(tree, { status: 'ACTIVE' })

    expect(result.matchedRows.map((row) => row.id)).not.toContain('se2302')
    expect(result.matchedRows.map((row) => row.id)).not.toContain('ba2301')
    expect(result.rows.map((row) => row.id)).not.toContain('se2302')
    expect(result.matchedRows).toHaveLength(8)
  })

  it('状态筛选为停用时，只命中停用节点并保留其祖先', () => {
    const result = filterOrganizationTree(tree, { status: 'DISABLED' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se2302', 'ba2301'])
    expect(result.rows.map((row) => row.id)).toEqual([
      'school',
      'cs',
      'se',
      'se2302',
      'mgt',
      'ba',
      'ba2301',
    ])
  })

  it('组合关键词与类型筛选', () => {
    const result = filterOrganizationTree(tree, { keyword: '2301', type: 'CLASS' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se2301', 'cse2301', 'ba2301'])
  })

  it('清空筛选条件后恢复全部节点', () => {
    const filtered = filterOrganizationTree(tree, { keyword: '不存在', type: 'CLASS' })

    expect(filtered.rows).toHaveLength(0)
    expect(filtered.matchedRows).toHaveLength(0)

    const restored = filterOrganizationTree(tree, {
      keyword: '',
      type: 'ALL',
      status: 'ALL',
      gradeYear: 'ALL',
    })

    expect(restored.rows).toHaveLength(10)
    expect(restored.matchedRows).toHaveLength(10)
  })

  it('按年级筛选只命中对应年份的班级，非班级仅作上下文祖先', () => {
    const result = filterOrganizationTree(tree, { gradeYear: 2023 })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se2301', 'se2302'])
    expect(result.rows.map((row) => row.id)).toEqual(['school', 'cs', 'se', 'se2301', 'se2302'])
    // 院系/专业本身不参与年级命中
    expect(result.rows.find((row) => row.id === 'cs')?.type).toBe('DEPARTMENT')
  })

  it('年级筛选「未设置」只命中没有年份的班级', () => {
    const result = filterOrganizationTree(tree, { gradeYear: 'UNSET' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['ba2301'])
    expect(result.rows.map((row) => row.id)).toEqual(['school', 'mgt', 'ba', 'ba2301'])
  })

  it('年级筛选可与关键词、类型筛选组合', () => {
    const result = filterOrganizationTree(tree, { gradeYear: 2023, type: 'CLASS' })

    expect(result.matchedRows.map((row) => row.id)).toEqual(['se2301', 'se2302'])

    const noMatch = filterOrganizationTree(tree, { gradeYear: 2025 })

    expect(noMatch.matchedRows).toEqual([])
    expect(noMatch.rows).toEqual([])
  })

  it('关键词无命中时返回空结果（不破坏原树）', () => {
    const result = filterOrganizationTree(tree, { keyword: 'zzz' })

    expect(result.tree).toEqual([])
    expect(result.rows).toEqual([])
    expect(result.matchedRows).toEqual([])
    expect(tree).toHaveLength(1)
  })
})

describe('splitHighlight', () => {
  it('空关键词时返回单段未命中文本', () => {
    expect(splitHighlight('计算机学院', '')).toEqual([{ text: '计算机学院', hit: false }])
    expect(splitHighlight('计算机学院', '   ')).toEqual([{ text: '计算机学院', hit: false }])
  })

  it('命中时保留原文大小写并标记命中片段', () => {
    expect(splitHighlight('ABC-2301', 'abc')).toEqual([
      { text: 'ABC', hit: true },
      { text: '-2301', hit: false },
    ])
  })

  it('支持多次命中', () => {
    expect(splitHighlight('abcabc', 'abc')).toEqual([
      { text: 'abc', hit: true },
      { text: 'abc', hit: true },
    ])
  })

  it('无命中时返回整段', () => {
    expect(splitHighlight('计算机学院', '软件')).toEqual([{ text: '计算机学院', hit: false }])
  })
})

describe('collectVisibleTreeRows', () => {
  const rows = flattenOrganizationTree(tree)

  it('默认全部展开，所有节点可见', () => {
    const visible = collectVisibleTreeRows(rows, new Set())

    expect(visible.map((row) => row.id)).toEqual(rows.map((row) => row.id))
    expect(visible.every((row) => !row.hasChildren || row.expanded)).toBe(true)
  })

  it('收起节点后隐藏其全部后代', () => {
    const visible = collectVisibleTreeRows(rows, new Set(['cs']))

    expect(visible.map((row) => row.id)).toEqual(['school', 'cs', 'mgt', 'ba', 'ba2301'])
    expect(visible.find((row) => row.id === 'cs')?.expanded).toBe(false)
  })

  it('只收起一个分支时其他分支保持展开', () => {
    const visible = collectVisibleTreeRows(rows, new Set(['se']))

    expect(visible.map((row) => row.id)).toEqual([
      'school',
      'cs',
      'se',
      'cse',
      'cse2301',
      'mgt',
      'ba',
      'ba2301',
    ])
  })

  it('forceExpand 时忽略收起状态，保证搜索结果可见', () => {
    const visible = collectVisibleTreeRows(rows, new Set(['cs', 'mgt']), true)

    expect(visible).toHaveLength(rows.length)
    expect(visible.every((row) => !row.hasChildren || row.expanded)).toBe(true)
  })

  it('只有存在可见子节点的行才显示展开箭头', () => {
    const visible = collectVisibleTreeRows(rows, new Set())

    expect(visible.find((row) => row.id === 'se2301')?.hasChildren).toBe(false)
    expect(visible.find((row) => row.id === 'school')?.hasChildren).toBe(true)
  })
})

describe('paginateRows', () => {
  const rows = Array.from({ length: 25 }, (_, index) => index + 1)

  it('按页切片并返回总数与页数', () => {
    const first = paginateRows(rows, 1, 20)

    expect(first.rows).toHaveLength(20)
    expect(first.total).toBe(25)
    expect(first.pageCount).toBe(2)
    expect(first.page).toBe(1)

    const second = paginateRows(rows, 2, 20)

    expect(second.rows).toEqual([21, 22, 23, 24, 25])
    expect(second.page).toBe(2)
  })

  it('页码越界时收敛到合法范围', () => {
    expect(paginateRows(rows, 99, 20).page).toBe(2)
    expect(paginateRows(rows, 0, 20).page).toBe(1)
    expect(paginateRows(rows, -3, 20).page).toBe(1)
  })

  it('空数据返回空切片但页数至少为 1', () => {
    const result = paginateRows([], 3, 20)

    expect(result.rows).toEqual([])
    expect(result.total).toBe(0)
    expect(result.pageCount).toBe(1)
    expect(result.page).toBe(1)
  })

  it('非法 pageSize 按 1 处理', () => {
    const result = paginateRows(rows, 1, 0)

    expect(result.rows).toEqual([1])
    expect(result.pageCount).toBe(25)
  })
})

describe('年级展示与选项派生', () => {
  it('非班级展示占位符，班级未填写展示「未设置」', () => {
    expect(formatGradeYear({ type: 'MAJOR', gradeYear: null })).toBe('—')
    expect(formatGradeYear({ type: 'DEPARTMENT', gradeYear: null })).toBe('—')
    expect(formatGradeYear({ type: 'CLASS', gradeYear: null })).toBe('未设置')
    expect(formatGradeYear({ type: 'CLASS', gradeYear: 2023 })).toBe('2023')
  })

  it('只从 CLASS 节点收集实际存在的年份，升序去重', () => {
    expect(collectClassGradeYears(tree)).toEqual([2023, 2024])
    expect(collectClassGradeYears([])).toEqual([])
  })

  it('下拉选项只包含数据中实际存在的年份（升序去重）', () => {
    expect(buildGradeYearOptions([])).toEqual([])
    expect(buildGradeYearOptions([2024, 2022, 2024])).toEqual([2022, 2024])
    // 不再补齐 2023-2026 等固定年份
    expect(buildGradeYearOptions([2027])).toEqual([2027])
  })
})
