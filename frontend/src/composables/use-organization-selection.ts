import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { computed, ref, watch, type ComputedRef } from 'vue'

/**
 * 组织节点的选中状态
 *
 * 选中项跟随可见结果收敛：首次加载、搜索或筛选把当前节点隐藏时，
 * 自动选中第一个可见节点，避免详情面板停留在不可见节点上。
 */
export function useOrganizationSelection(
  allRows: ComputedRef<OrganizationFlatNode[]>,
  visibleRows: ComputedRef<OrganizationFlatNode[]>,
) {
  const selectedId = ref('')

  const selectedNode = computed<OrganizationFlatNode | null>(
    () => allRows.value.find((row) => row.id === selectedId.value) ?? null,
  )

  /** 从根到当前节点的面包屑（数据范围裁剪后可能缺少上级） */
  const selectedPathNodes = computed<OrganizationFlatNode[]>(() => {
    const node = selectedNode.value

    if (!node) return []

    return node.pathIds
      .map((id) => allRows.value.find((row) => row.id === id))
      .filter((item): item is OrganizationFlatNode => Boolean(item))
  })

  const parentName = computed(() => {
    const node = selectedNode.value

    if (!node) return '—'
    if (!node.parentId) return '根节点'

    return allRows.value.find((row) => row.id === node.parentId)?.name ?? '—'
  })

  function selectNode(id: string): void {
    selectedId.value = id
  }

  watch(
    visibleRows,
    (rows) => {
      if (rows.length === 0) return
      if (rows.some((row) => row.id === selectedId.value)) return

      selectNode(rows[0]!.id)
    },
    { immediate: true },
  )

  return {
    selectedId,
    selectedNode,
    selectedPathNodes,
    parentName,
    selectNode,
  }
}
