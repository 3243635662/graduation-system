import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

/**
 * 组织树展开状态
 *
 * 以「已收起节点 ID」的形式持久化，与主题、侧边栏配置使用同一套
 * Pinia persistedstate 机制，显式写入 localStorage，刷新后保留用户偏好。
 *
 * 存数组而不是 Set：JSON 序列化会把 Set 变成空对象，数组才能正确往返。
 */
export const useOrganizationTreeStore = defineStore(
  'organization-tree',
  () => {
    const collapsedIds = shallowRef<string[]>([])

    function toggleCollapsed(id: string): void {
      const next = new Set(collapsedIds.value)

      if (next.has(id)) next.delete(id)
      else next.add(id)

      collapsedIds.value = [...next]
    }

    function collapseAll(ids: readonly string[]): void {
      collapsedIds.value = [...new Set(ids)]
    }

    function expandAll(): void {
      collapsedIds.value = []
    }

    return {
      collapsedIds,
      toggleCollapsed,
      collapseAll,
      expandAll,
    }
  },
  {
    persist: {
      storage: typeof localStorage !== 'undefined' ? localStorage : undefined,
    },
  },
)
