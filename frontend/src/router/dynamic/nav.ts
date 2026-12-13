import type { NavGroup, NavItem } from '@/components/app-sidebar/types'
import type { MenuTreeNode } from '@graduation/shared'

import { resolveMenuIcon } from './icons'

/**
 * 菜单树 -> 侧边栏导航数据
 *
 * - toNavGroups：折叠风格/分类风格模式只支持两级，目录内所有层级的页面拍平到同一分组
 * - toVercelNavGroups：Vercel 风格保留目录层级，供逐级钻取
 *
 * 根级 PAGE          -> 独立分组
 * 目录下的直接页面   -> 归入以目录名命名的分组
 * 子目录（Vercel）   -> 保留为有 children 的父菜单项
 */

function toNavItem(node: MenuTreeNode): NavItem {
  const icon = resolveMenuIcon(node.icon)
  const children = (node.children ?? []).filter((child) => child.visible !== false)

  if (children.length > 0) {
    return {
      title: node.title,
      icon,
      items: children.map(toNavItem),
    }
  }

  return {
    title: node.title,
    url: node.path ?? '/',
    icon,
  }
}

/** 收集目录下所有层级的 PAGE，供折叠风格/分类风格模式拍平成两级 */
function collectDirectoryPages(node: MenuTreeNode): MenuTreeNode[] {
  const children = (node.children ?? []).filter((child) => child.visible !== false)

  return children.flatMap((child) =>
    child.type === 'PAGE' ? [child] : collectDirectoryPages(child),
  )
}

export function toNavGroups(menuTree: MenuTreeNode[]): NavGroup[] {
  const groups: NavGroup[] = []

  for (const node of menuTree) {
    if (node.visible === false) continue

    if (node.type === 'PAGE') {
      groups.push({
        title: node.title,
        icon: resolveMenuIcon(node.icon),
        items: [toNavItem(node)],
      })
      continue
    }

    const pages = collectDirectoryPages(node)

    if (pages.length > 0) {
      groups.push({
        title: node.title,
        icon: resolveMenuIcon(node.icon),
        items: pages.map(toNavItem),
      })
    }
  }

  return groups
}

/** Vercel 风格：保留目录层级，供逐级钻取 */
export function toVercelNavGroups(menuTree: MenuTreeNode[]): NavGroup[] {
  const groups: NavGroup[] = []

  for (const node of menuTree) {
    if (node.visible === false) continue

    if (node.type === 'PAGE') {
      groups.push({
        title: node.title,
        icon: resolveMenuIcon(node.icon),
        items: [toNavItem(node)],
      })
      continue
    }

    const children = (node.children ?? []).filter((child) => child.visible !== false)

    if (children.length > 0) {
      groups.push({
        title: node.title,
        icon: resolveMenuIcon(node.icon),
        items: children.map(toNavItem),
      })
    }
  }

  return groups
}

/** 拍平菜单树中的所有页面节点，供搜索面板 / 动态路由使用 */
export function flattenPages(menuTree: MenuTreeNode[]): MenuTreeNode[] {
  return menuTree.flatMap((node) => {
    if (node.type === 'PAGE') return [node]
    return flattenPages(node.children ?? [])
  })
}

/**
 * 菜单树去重
 *
 * 多角色合并后同一个菜单可能重复出现，这里以 id（无 id 时用 code）为单位全局去重，
 * 并返回全新对象，避免修改调用方传入的数据。
 */
export function dedupeMenuTree(menuTree: MenuTreeNode[]): MenuTreeNode[] {
  const seen = new Set<string>()

  const walk = (nodes: MenuTreeNode[]): MenuTreeNode[] =>
    nodes.flatMap((node) => {
      const key = node.id ?? `${node.type}:${node.code}`

      if (seen.has(key)) {
        console.error(`[menu] 菜单 ${node.code} 重复出现，已忽略重复节点`)

        return []
      }

      seen.add(key)

      const children = node.children ? walk(node.children) : undefined

      return [
        {
          ...node,
          children: children && children.length > 0 ? children : undefined,
        },
      ]
    })

  return walk(menuTree)
}
