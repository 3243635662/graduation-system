import type { MenuTreeNode } from '@graduation/shared'
import { describe, expect, it } from 'vitest'

import { resolveHeaderBreadcrumbs } from '../breadcrumb'

const menuTree: MenuTreeNode[] = [
  {
    code: 'ORG_DIR',
    title: '基础设置',
    path: null,
    type: 'DIRECTORY',
    sortOrder: 1,
    children: [
      {
        code: 'ORGANIZATION_TREE',
        title: '学校与院系',
        path: '/organizations',
        type: 'PAGE',
        componentKey: 'organizations/index',
        sortOrder: 1,
      },
    ],
  },
  {
    code: 'USER_DIR',
    title: '用户与档案',
    path: null,
    type: 'DIRECTORY',
    sortOrder: 2,
    children: [
      {
        code: 'STAFF_PROFILES',
        title: '教职工档案',
        path: '/staff',
        type: 'PAGE',
        componentKey: 'staff/index',
        sortOrder: 1,
      },
    ],
  },
]

describe('resolveHeaderBreadcrumbs', () => {
  it('解析菜单树中的常规页面路径', () => {
    expect(resolveHeaderBreadcrumbs(menuTree, '/organizations')).toEqual([
      { title: '基础设置', to: undefined },
      { title: '学校与院系', to: undefined },
    ])
  })

  it('进入 ?view=import 子视图时，父级页面变为可点击返回链接并追加子视图名称', () => {
    expect(resolveHeaderBreadcrumbs(menuTree, '/staff', 'import')).toEqual([
      { title: '用户与档案', to: undefined },
      { title: '教职工档案', to: '/staff' },
      { title: '批量导入' },
    ])
  })

  it('支持非菜单静态子路由（如个人中心、批次回收站）', () => {
    expect(resolveHeaderBreadcrumbs(menuTree, '/profile')).toEqual([{ title: '个人中心' }])
    expect(resolveHeaderBreadcrumbs(menuTree, '/graduation-batches/recycle-bin')).toEqual([
      { title: '毕业管理' },
      { title: '毕业批次与名单', to: '/graduation-batches' },
      { title: '回收站' },
    ])
  })
})
