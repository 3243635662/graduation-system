import type { OrganizationStatus, OrganizationType } from '../../../../generated/prisma/client.js'

/** 组织树的固定层级：SCHOOL → DEPARTMENT → MAJOR → CLASS */
export const ORGANIZATION_PARENT_TYPE: Readonly<Record<OrganizationType, OrganizationType | null>> =
  {
    SCHOOL: null,
    DEPARTMENT: 'SCHOOL',
    MAJOR: 'DEPARTMENT',
    CLASS: 'MAJOR',
  }

/** 组织树节点响应结构 */
export interface OrganizationTreeNode {
  id: string
  name: string
  code: string
  type: OrganizationType
  status: OrganizationStatus
  sortOrder: number
  /** 班级入学年份（届别），仅 CLASS 可能有值；其余类型恒为 null */
  gradeYear: number | null
  parentId: string | null
  children: OrganizationTreeNode[]
}

/** 参与建树的最小字段集合 */
export interface OrganizationRow {
  id: string
  name: string
  code: string
  type: OrganizationType
  status: OrganizationStatus
  sortOrder: number
  /** 老数据可能没有该列值，建树时统一归一为 null */
  gradeYear?: number | null
  parentId: string | null
}

export interface CreateOrganizationInput {
  name: string
  code: string
  type: OrganizationType
  parentId?: string | null
  sortOrder?: number
  /** 仅 type=CLASS 允许传值，其余类型会被服务层拒绝 */
  gradeYear?: number | null
}

export interface UpdateOrganizationInput {
  name?: string
  sortOrder?: number
  status?: OrganizationStatus
  /** 仅当前节点在库中为 CLASS 时允许传值；不传表示保持原值 */
  gradeYear?: number | null
  /** 操作原因（停用等），仅写入审计，不参与业务判断 */
  reason?: string
}

/**
 * 组织树读取范围（显式声明，杜绝「忘记传范围就退化为全量」）
 *
 * - ALL    ：明确允许全量读取，仅限已解析为 GLOBAL 范围的调用方
 * - SUBTREE：只读取给定组织 id 集合，空集合必须返回空结果
 *
 * 没有 NONE 分支：无可用范围时在 Controller / ScopeService 层直接 403，
 * 不允许把「没有范围」表达成可以被忽略的参数。
 */
export type OrganizationTreeScope = { kind: 'ALL' } | { kind: 'SUBTREE'; orgUnitIds: string[] }

/** 完整祖先链层级：从根到直接父节点 */
export const EXPECTED_ANCESTOR_TYPES: Readonly<Record<OrganizationType, OrganizationType[]>> = {
  SCHOOL: [],
  DEPARTMENT: ['SCHOOL'],
  MAJOR: ['SCHOOL', 'DEPARTMENT'],
  CLASS: ['SCHOOL', 'DEPARTMENT', 'MAJOR'],
}

/** 组织树最大深度（SCHOOL → DEPARTMENT → MAJOR → CLASS），用于防御异常数据 */
export const MAX_ORGANIZATION_DEPTH = 4

/** 停用组织时可能被保留的有效关系类型（不会自动撤销） */
export type OrganizationDisableWarningCode =
  | 'TEACHER_CLASS_DUTY'
  | 'COUNSELOR_ASSIGNMENT'
  | 'CLASS_COORDINATOR'
  | 'COORDINATOR_OVERRIDE'

/**
 * 停用成功后的提示
 *
 * 只统计「当前有效」的关系，且覆盖整个被停用的子树。
 * 停用不会撤销任何记录，恢复组织后这些关系按现有规则继续生效。
 */
export interface OrganizationDisableWarning {
  code: OrganizationDisableWarningCode
  label: string
  count: number
}

/** 停用被拒绝的原因，随 409 响应的 data 返回 */
export type OrganizationDisableBlockReason = 'ACTIVE_DESCENDANTS' | 'STUDENTS_IN_CLASSES'

/** 更新接口响应：正常节点；停用成功且仍有有效关系时附带 warnings */
export type OrganizationUpdateResult = OrganizationTreeNode & {
  warnings?: OrganizationDisableWarning[]
}

/**
 * 归一化响应中的 gradeYear
 *
 * 入库侧已经禁止给非班级写值，这里再兜一层：
 * 即使库中存在历史脏数据，非班级节点对外也始终返回 null。
 */
export function normalizeGradeYear(
  type: OrganizationType,
  gradeYear?: number | null,
): number | null {
  if (type !== 'CLASS') return null

  return gradeYear ?? null
}

/** 同级排序：sortOrder 升序，其次 code 码点升序（不依赖运行环境 ICU） */
function compareOrganization(a: OrganizationRow, b: OrganizationRow): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
  if (a.code === b.code) return 0

  return a.code < b.code ? -1 : 1
}

/**
 * 由邻接表行构建组织树。
 *
 * 规则：
 * 1. 停用节点及其整棵子树默认不返回（与菜单树一致，避免「父级停用但子级仍可见」）。
 * 2. 出现断链（父节点缺失）或循环引用时丢弃该节点，绝不把它提升为根节点。
 * 3. includeDisabled 为 true 时返回完整结构，供管理端查看与修复。
 * 4. allowMissingParent 用于「数据范围已经裁剪过」的查询：
 *    此时父节点不在结果集中是正常现象，应把该节点当作根节点返回，
 *    而不是把整棵子树丢弃。
 */
export function buildOrganizationTree(
  rows: OrganizationRow[],
  includeDisabled = false,
  allowMissingParent = false,
): OrganizationTreeNode[] {
  const candidates = includeDisabled ? rows : rows.filter((row) => row.status === 'ACTIVE')
  const byId = new Map(candidates.map((row) => [row.id, row]))

  /** 祖先链必须完整且全部可见，否则该节点不可用 */
  const hasIntactAncestry = (row: OrganizationRow): boolean => {
    const seen = new Set<string>([row.id])
    let cursor = row.parentId

    while (cursor) {
      if (seen.has(cursor)) return false

      seen.add(cursor)

      const parent = byId.get(cursor)

      if (!parent) return allowMissingParent

      cursor = parent.parentId
    }

    return true
  }

  const effective = candidates.filter(hasIntactAncestry)
  const childrenByParent = new Map<string, OrganizationRow[]>()

  for (const row of effective) {
    if (!row.parentId) continue

    const siblings = childrenByParent.get(row.parentId)

    if (siblings) siblings.push(row)
    else childrenByParent.set(row.parentId, [row])
  }

  const toNode = (row: OrganizationRow): OrganizationTreeNode => ({
    id: row.id,
    name: row.name,
    code: row.code,
    type: row.type,
    status: row.status,
    sortOrder: row.sortOrder,
    gradeYear: normalizeGradeYear(row.type, row.gradeYear),
    parentId: row.parentId,
    children: (childrenByParent.get(row.id) ?? []).toSorted(compareOrganization).map(toNode),
  })

  return effective
    .filter((row) => !row.parentId || !byId.has(row.parentId))
    .toSorted(compareOrganization)
    .map(toNode)
}
