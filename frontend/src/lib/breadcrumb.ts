import type { MenuTreeNode } from '@graduation/shared'

export interface HeaderBreadcrumbItem {
  title: string
  to?: string
}

const VIEW_LABELS: Readonly<Record<string, string>> = {
  import: '批量导入',
  roster: '批次学生名单',
  result: '导入结果',
}

const STATIC_ROUTE_TRAILS: Readonly<Record<string, HeaderBreadcrumbItem[]>> = {
  '/profile': [{ title: '个人中心' }],
  '/settings': [{ title: '系统管理' }, { title: '系统设置' }],
  '/settings/storage': [{ title: '系统管理' }, { title: '系统设置' }],
  '/graduation-batches/recycle-bin': [
    { title: '毕业管理' },
    { title: '毕业批次与名单', to: '/graduation-batches' },
    { title: '回收站' },
  ],
}

function findMenuTrail(
  nodes: readonly MenuTreeNode[],
  targetPath: string,
  ancestors: MenuTreeNode[] = [],
): MenuTreeNode[] | null {
  for (const node of nodes) {
    const currentTrail = [...ancestors, node]

    if (node.type === 'PAGE' && node.path === targetPath) {
      return currentTrail
    }

    if (node.children?.length) {
      const found = findMenuTrail(node.children, targetPath, currentTrail)
      if (found) return found
    }
  }

  return null
}

/**
 * 根据当前路由路径、query.view 与动态菜单树生成顶部面包屑。
 *
 * - 菜单目录节点仅展示名称，不可点击；
 * - 处于 ?view=import 等子视图时，父级页面变为可点击返回链接，末尾追加子视图名称。
 */
export function resolveHeaderBreadcrumbs(
  menuTree: readonly MenuTreeNode[],
  path: string,
  viewQuery?: unknown,
): HeaderBreadcrumbItem[] {
  const viewKey = typeof viewQuery === 'string' ? viewQuery : null
  const viewLabel = viewKey ? VIEW_LABELS[viewKey] : undefined

  const menuTrail = findMenuTrail(menuTree, path)

  if (menuTrail && menuTrail.length > 0) {
    const items: HeaderBreadcrumbItem[] = menuTrail.map((node, index) => {
      const isLastMenuNode = index === menuTrail.length - 1

      return {
        title: node.title,
        // 仅当进入子视图时，当前菜单页才需要作为返回链接
        to: isLastMenuNode && viewLabel && node.path ? node.path : undefined,
      }
    })

    if (viewLabel) items.push({ title: viewLabel })

    return items
  }

  const staticTrail = STATIC_ROUTE_TRAILS[path]
  if (staticTrail) {
    return viewLabel ? [...staticTrail, { title: viewLabel }] : staticTrail
  }

  return viewLabel ? [{ title: viewLabel }] : []
}
