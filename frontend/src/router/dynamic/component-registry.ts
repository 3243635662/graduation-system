import { DEFAULT_MENU_TREE } from '@graduation/shared'
import type { RouteRecordRaw } from 'vue-router'

import { flattenPages } from './nav'

/**
 * 页面组件注册表
 *
 * 使用 Vite 的 import.meta.glob 收集 src/views 下的页面文件，
 * 但只有「共享菜单树中登记的 PAGE componentKey」才允许注册为动态路由组件。
 *
 * 约定：componentKey 与文件路径一致，例如：
 *   dashboard/index  ->  src/views/dashboard/index.vue
 *
 * 这样即使数据库被手工写入一个指向占位页（如 thesis/submission）的 componentKey，
 * 也不会凭空注册出可访问的空壳路由；新增业务页面必须先登记到菜单白名单。
 *
 * 动态业务页面必须放在 src/views 下，
 * 因为 src/pages 会被 vue-router 自动路由插件提前生成为静态路由。
 */
const viewModules = import.meta.glob('/src/views/**/*.vue')

/** 兜底组件：componentKey 找不到对应文件时渲染，避免整页白屏 */
const MissingView = () => import('@/views/_shared/missing-view.vue')

export type ViewComponentLoader = NonNullable<RouteRecordRaw['component']>

function normalizeComponentKey(componentKey?: string | null): string {
  if (!componentKey) return ''
  return componentKey.replace(/^\/+/, '').replace(/\.vue$/, '')
}

/** 代码层白名单：只有共享菜单树中真实登记的 PAGE 才允许被动态注册 */
const allowedComponentKeys = new Set(
  flattenPages(DEFAULT_MENU_TREE)
    .map((node) => normalizeComponentKey(node.componentKey))
    .filter(Boolean),
)

function isAllowedComponentKey(normalized: string): boolean {
  return allowedComponentKeys.has(normalized)
}

export function resolveViewComponent(componentKey?: string | null): ViewComponentLoader {
  const normalized = normalizeComponentKey(componentKey)

  if (!normalized || !isAllowedComponentKey(normalized)) {
    if (normalized) {
      console.warn(
        `[router] componentKey "${componentKey}" 未在菜单白名单中登记，拒绝注册该页面组件`,
      )
    }

    return MissingView as ViewComponentLoader
  }

  const modulePath = `/src/views/${normalized}.vue`
  const loader = viewModules[modulePath]

  if (!loader) {
    console.warn(`[router] 未找到页面组件 ${modulePath}，请检查菜单的 componentKey 配置是否正确`)

    return MissingView as ViewComponentLoader
  }

  return loader as ViewComponentLoader
}

/** 判断某个 componentKey 是否既在菜单白名单中、又能命中本地页面文件 */
export function hasViewComponent(componentKey: string): boolean {
  const normalized = normalizeComponentKey(componentKey)

  if (!normalized || !isAllowedComponentKey(normalized)) return false

  return Boolean(viewModules[`/src/views/${normalized}.vue`])
}
