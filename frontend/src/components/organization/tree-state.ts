import type { OrganizationFlatNode } from '@/lib/organization-tree'

/**
 * 组织树递归渲染所需的共享状态与动作
 *
 * 页面构造一次并通过 props 逐层传递，避免每个节点重复注入依赖。
 */
export interface OrganizationTreeState {
  selectedId: string
  keyword: string
  collapsedIds: ReadonlySet<string>
  forceExpand: boolean
  selectNode: (id: string) => void
  viewNode: (node: OrganizationFlatNode) => void
  editNode: (node: OrganizationFlatNode) => void
  createChild: (node: OrganizationFlatNode) => void
  toggleStatus: (node: OrganizationFlatNode) => void
  toggleExpand: (id: string) => void
}
