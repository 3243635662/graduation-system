import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

/**
 * 侧边栏菜单样式：
 * - collapsible：模板默认样式，分组标题固定，子菜单按需折叠
 * - vercel：点击菜单逐级进入下一层，带返回按钮
 * - grouped：分类风格，点击分组标题折叠/展开整组
 */
export type NavigationMode = 'collapsible' | 'vercel' | 'grouped'

/**
 * Sidebar configuration store
 * Manages user preferences for sidebar navigation mode
 */
export const useSidebarConfigStore = defineStore(
  'sidebar-config',
  () => {
    const navigationMode = shallowRef<NavigationMode>('collapsible')

    function setNavigationMode(mode: NavigationMode) {
      navigationMode.value = mode
    }

    return {
      navigationMode,
      setNavigationMode,
    }
  },
  {
    persist: {
      storage: typeof localStorage !== 'undefined' ? localStorage : undefined,
      // 兼容旧版本持久化的 expanded 等取值，回退到模板默认的折叠风格
      afterHydrate: ({ store }) => {
        const mode = store.navigationMode as string
        if (!['collapsible', 'vercel', 'grouped'].includes(mode)) {
          store.navigationMode = 'collapsible'
        }
      },
    },
  },
)
