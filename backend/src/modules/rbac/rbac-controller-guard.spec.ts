import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 授权内核不是全局守卫：漏写装饰器的 Controller 会退化成「只要登录就能访问」。
 * 这条架构测试把「新模块必须显式挂权限」固化下来。
 *
 * 豁免清单仅限无需功能权限的个人/认证接口，新增豁免必须写明理由。
 */
const EXEMPT_CONTROLLERS: Record<string, string> = {
  'auth/auth.controller.ts': '登录、注册、刷新等认证入口本身不要求已登录',
  'menus/menus.controller.ts': '当前用户个人菜单，只依赖身份',
  'profiles/my-classes.controller.ts': '当前教师个人班级列表，只依赖身份',
}

function collectControllers(dir: string): string[] {
  const result: string[] = []

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      result.push(...collectControllers(absolute))
    } else if (entry.name.endsWith('.controller.ts')) {
      result.push(absolute)
    }
  }

  return result
}

const moduleRoot = path.resolve(process.cwd(), 'src/modules')

describe('Controller 授权守卫架构约束', () => {
  const controllers = collectControllers(moduleRoot)

  it('扫描到业务 Controller', () => {
    expect(controllers.length).toBeGreaterThan(15)
  })

  for (const file of controllers) {
    const relative = path.relative(moduleRoot, file).replace(/\\/g, '/')

    it(`${relative} 显式声明身份与权限守卫`, () => {
      const source = fs.readFileSync(file, 'utf8')
      const exempt = EXEMPT_CONTROLLERS[relative]

      if (exempt) {
        expect(source).toContain('AccessTokenGuard')

        return
      }

      expect(source).toContain('AccessTokenGuard')
      expect(source).toContain('PermissionsGuard')
      expect(source).toMatch(/@RequirePermissions\(/)
    })
  }
})
