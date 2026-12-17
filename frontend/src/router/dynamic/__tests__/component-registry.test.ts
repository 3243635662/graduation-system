import { describe, expect, it, vi } from 'vitest'

import { hasViewComponent, resolveViewComponent } from '../component-registry'

describe('component registry whitelist', () => {
  it('登记在菜单树中的 componentKey 可以解析', () => {
    expect(hasViewComponent('dashboard/index')).toBe(true)
  })

  it('未登记的占位页面 componentKey 不能注册为动态路由组件', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(hasViewComponent('thesis/submission')).toBe(false)

    // 兜底组件与未知 componentKey 返回同一个 MissingView loader
    const missing = resolveViewComponent('__not_registered__')

    expect(resolveViewComponent('thesis/submission')).toBe(missing)
    expect(warnSpy).toHaveBeenCalled()

    warnSpy.mockRestore()
  })
})
