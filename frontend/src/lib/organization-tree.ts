import type {
  OrganizationNode,
  OrganizationStatus,
  OrganizationType,
} from '@/services/types/rbac.type'

/**
 * 组织树的前端派生工具
 *
 * 数据源只有一次 `GET /organizations/tree`（后端已按数据范围裁剪），
 * 搜索、筛选、路径与分页全部在已授权数据上计算，不额外请求任何节点。
 */

export type OrganizationTypeFilter = OrganizationType | 'ALL'
export type OrganizationStatusFilter = OrganizationStatus | 'ALL'
/** 年级筛选：全部 / 未设置 / 具体年份；只对 CLASS 生效，其它类型仅作为上下文祖先保留 */
export type OrganizationGradeYearFilter = number | 'ALL' | 'UNSET'

/** 扁平化后的组织节点，包含展示与筛选所需的派生字段 */
export interface OrganizationFlatNode {
  id: string
  name: string
  code: string
  type: OrganizationType
  status: OrganizationStatus
  sortOrder: number
  /** 班级入学年份（届别）；非班级恒为 null */
  gradeYear: number | null
  parentId: string | null
  /** 从根开始的层级深度，根为 0 */
  depth: number
  /** 完整名称路径，如「示范大学 / 计算机学院 / 软件工程」 */
  path: string
  /** 从根到当前节点的 ID 链，用于详情面包屑跳转 */
  pathIds: string[]
  /** 原始树中的直接下级数量 */
  childCount: number
}

export interface OrganizationFilterOptions {
  keyword?: string
  type?: OrganizationTypeFilter
  status?: OrganizationStatusFilter
  gradeYear?: OrganizationGradeYearFilter
}

export interface OrganizationFilteredNode {
  node: OrganizationFlatNode
  /** 自身是否命中筛选条件；false 表示仅作为上下文祖先保留 */
  matched: boolean
  children: OrganizationFilteredNode[]
}

export interface OrganizationFilterResult {
  /** 过滤后的树：命中节点 + 必要的祖先 */
  tree: OrganizationFilteredNode[]
  /** 过滤后树的先序扁平化，供树视图渲染（包含仅作为上下文的祖先） */
  rows: OrganizationFlatNode[]
  /** 仅命中筛选条件的节点，供表格视图与分页使用 */
  matchedRows: OrganizationFlatNode[]
}

export interface PaginatedRows<T> {
  rows: T[]
  total: number
  pageCount: number
  /** 经过范围收敛后的页码，用于回传给分页组件 */
  page: number
}

function makeFlatNode(
  node: OrganizationNode,
  depth: number,
  path: string,
  pathIds: string[],
): OrganizationFlatNode {
  return {
    id: node.id,
    name: node.name,
    code: node.code,
    type: node.type,
    status: node.status,
    sortOrder: node.sortOrder,
    gradeYear: node.gradeYear ?? null,
    parentId: node.parentId,
    depth,
    path,
    pathIds,
    childCount: node.children?.length ?? 0,
  }
}

/** 年级展示文案：非班级为占位符，班级未填写时为「未设置」 */
export function formatGradeYear(node: Pick<OrganizationFlatNode, 'type' | 'gradeYear'>): string {
  if (node.type !== 'CLASS') return '—'

  return node.gradeYear === null || node.gradeYear === undefined ? '未设置' : String(node.gradeYear)
}

/**
 * 年份升序排列
 *
 * 前端 tsconfig 的 lib 未包含 ES2023，暂时无法使用 toSorted，
 * 因此这里复制一份再排序，避免修改调用方传入的数组。
 */
function sortYearsAscending(years: Iterable<number>): number[] {
  // oxlint-disable-next-line unicorn/no-array-sort -- 与上方同样原因：lib 中没有 toSorted
  return [...years].sort((a, b) => a - b)
}

/** 从已授权组织树中提取实际存在的班级年份（升序、去重） */
export function collectClassGradeYears(nodes: readonly OrganizationNode[]): number[] {
  const years = new Set<number>()

  const walk = (list: readonly OrganizationNode[]): void => {
    for (const node of list) {
      if (node.type === 'CLASS' && typeof node.gradeYear === 'number') {
        years.add(node.gradeYear)
      }

      if (node.children?.length) walk(node.children)
    }
  }

  walk(nodes)

  return sortYearsAscending(years)
}

/**
 * 年级下拉选项
 *
 * 只展示当前已授权组织树中 CLASS 实际存在的年份（升序去重），
 * 不补充固定年份：数据里没有的年份不该出现在筛选里。
 * 「全部年份」与「未设置」是静态选项，不参与该列表。
 */
export function buildGradeYearOptions(years: readonly number[]): number[] {
  return sortYearsAscending(new Set(years))
}

/** 先序扁平化整棵树，并计算层级、路径与路径 ID 链 */
export function flattenOrganizationTree(nodes: OrganizationNode[]): OrganizationFlatNode[] {
  const result: OrganizationFlatNode[] = []

  const walk = (
    list: OrganizationNode[],
    depth: number,
    parentPath: string,
    parentPathIds: string[],
  ): void => {
    for (const node of list) {
      const path = parentPath ? `${parentPath} / ${node.name}` : node.name
      const pathIds = [...parentPathIds, node.id]

      result.push(makeFlatNode(node, depth, path, pathIds))

      if (node.children?.length) {
        walk(node.children, depth + 1, path, pathIds)
      }
    }
  }

  walk(nodes, 0, '', [])

  return result
}

/**
 * 按关键词 / 类型 / 状态 / 年级过滤组织树
 *
 * 规则：
 * 1. 命中节点保留，并保留其必要的祖先，保证用户能看到层级位置；
 * 2. 状态筛选为「启用」时，停用节点及其整棵子树不参与（与业务上的不可用语义一致）；
 * 3. 状态筛选为「停用」时，只把停用节点标记为命中，祖先作为上下文保留；
 * 4. 年级筛选只命中 CLASS 节点，非班级节点在该筛选下仅作为上下文祖先保留；
 * 5. 不做任何隐式排序，顺序沿用后端树。
 */
export function filterOrganizationTree(
  nodes: OrganizationNode[],
  options: OrganizationFilterOptions = {},
): OrganizationFilterResult {
  const keyword = options.keyword?.trim().toLowerCase() ?? ''
  const typeFilter = options.type ?? 'ALL'
  const statusFilter = options.status ?? 'ALL'
  const gradeYearFilter = options.gradeYear ?? 'ALL'

  interface WalkResult {
    filtered: OrganizationFilteredNode[]
    rows: OrganizationFlatNode[]
    matchedRows: OrganizationFlatNode[]
  }

  const walk = (
    list: OrganizationNode[],
    depth: number,
    parentPath: string,
    parentPathIds: string[],
  ): WalkResult => {
    const filtered: OrganizationFilteredNode[] = []
    const rows: OrganizationFlatNode[] = []
    const matchedRows: OrganizationFlatNode[] = []

    for (const node of list) {
      if (statusFilter === 'ACTIVE' && node.status === 'DISABLED') continue

      const path = parentPath ? `${parentPath} / ${node.name}` : node.name
      const pathIds = [...parentPathIds, node.id]
      const flat = makeFlatNode(node, depth, path, pathIds)

      const typeMatches = typeFilter === 'ALL' || node.type === typeFilter
      const statusMatches = statusFilter === 'ALL' || node.status === statusFilter
      const keywordMatches =
        keyword === '' ||
        node.name.toLowerCase().includes(keyword) ||
        node.code.toLowerCase().includes(keyword)
      const gradeYearMatches =
        gradeYearFilter === 'ALL' ||
        (node.type === 'CLASS' &&
          (gradeYearFilter === 'UNSET'
            ? node.gradeYear === null || node.gradeYear === undefined
            : node.gradeYear === gradeYearFilter))
      const matched = typeMatches && statusMatches && keywordMatches && gradeYearMatches

      const childResult = walk(node.children ?? [], depth + 1, path, pathIds)

      if (!matched && childResult.filtered.length === 0) continue

      filtered.push({ node: flat, matched, children: childResult.filtered })
      rows.push(flat, ...childResult.rows)

      if (matched) matchedRows.push(flat)
      matchedRows.push(...childResult.matchedRows)
    }

    return { filtered, rows, matchedRows }
  }

  const result = walk(nodes, 0, '', [])

  return {
    tree: result.filtered,
    rows: result.rows,
    matchedRows: result.matchedRows,
  }
}

// 高亮工具已迁移到 lib/highlight.ts，这里保留导出避免既有引用断裂
export { splitHighlight, type HighlightSegment } from './highlight'

/** 树视图渲染行：额外带上展开状态，供树节点组件使用 */
export interface OrganizationTreeRow extends OrganizationFlatNode {
  /** 过滤后是否还有可见子节点 */
  hasChildren: boolean
  /** 当前是否处于展开状态 */
  expanded: boolean
}

/**
 * 根据收起集合计算树视图可见行
 *
 * - 默认全部展开，只有显式收起的节点才隐藏其后代；
 * - forceExpand 用于搜索/筛选：命中结果必须可见，因此忽略收起状态；
 * - hasChildren 以「过滤后的可见行」为准，避免出现点了没反应的箭头。
 */
export function collectVisibleTreeRows(
  rows: readonly OrganizationFlatNode[],
  collapsedIds: ReadonlySet<string>,
  forceExpand = false,
): OrganizationTreeRow[] {
  const parentIds = new Set<string>()

  for (const row of rows) {
    if (row.parentId) parentIds.add(row.parentId)
  }

  const visible: OrganizationTreeRow[] = []

  for (const row of rows) {
    const collapsedAncestor =
      !forceExpand && row.pathIds.slice(0, -1).some((id) => collapsedIds.has(id))

    if (collapsedAncestor) continue

    const hasChildren = parentIds.has(row.id)

    visible.push({
      ...row,
      hasChildren,
      expanded: hasChildren && (forceExpand || !collapsedIds.has(row.id)),
    })
  }

  return visible
}

/** 本地分页：页码越界时收敛到合法范围，避免切片为空 */
export function paginateRows<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): PaginatedRows<T> {
  const size = Math.max(1, Math.trunc(pageSize) || 1)
  const total = rows.length
  const pageCount = Math.max(1, Math.ceil(total / size))
  const requested = Math.trunc(page) || 1
  const safePage = Math.min(Math.max(1, requested), pageCount)
  const start = (safePage - 1) * size

  return {
    rows: rows.slice(start, start + size),
    total,
    pageCount,
    page: safePage,
  }
}
