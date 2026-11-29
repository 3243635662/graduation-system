import { collectVisibleTreeRows, type OrganizationFlatNode } from '@/lib/organization-tree'
import { useOrganizationTreeStore } from '@/stores/organization-tree'
import { computed, type ComputedRef } from 'vue'

/**
 * 组织树的展开/收起状态
 *
 * 收起集合持久化在 Pinia store 中，刷新后仍保留用户偏好。
 * 搜索/筛选期间由 forceExpand 强制展开，保证命中节点始终可见，
 * 清空筛选后恢复用户手动收起的状态。
 */
export function useOrganizationTreeExpansion(
  rows: ComputedRef<OrganizationFlatNode[]>,
  forceExpand: ComputedRef<boolean>,
) {
  const store = useOrganizationTreeStore()

  const collapsedIds = computed(() => new Set(store.collapsedIds))

  const visibleRows = computed(() =>
    collectVisibleTreeRows(rows.value, collapsedIds.value, forceExpand.value),
  )

  /** 只有当前可见行里确实存在被收起的节点时才提示「全部展开」 */
  const hasCollapsed = computed(() => rows.value.some((row) => collapsedIds.value.has(row.id)))

  function toggleExpand(id: string): void {
    store.toggleCollapsed(id)
  }

  function expandAll(): void {
    store.expandAll()
  }

  function collapseAll(): void {
    const ids: string[] = []

    for (const row of rows.value) {
      if (row.childCount > 0) ids.push(row.id)
    }

    store.collapseAll(ids)
  }

  return {
    collapsedIds,
    visibleRows,
    hasCollapsed,
    toggleExpand,
    expandAll,
    collapseAll,
  }
}
