import { describe, expect, it, vi } from 'vitest'

import { getRevealOrigin, maxRevealRadius, useThemeTransition } from '../use-theme-transition'

describe('theme transition geometry', () => {
  it('优先使用真实指针坐标', () => {
    const origin = getRevealOrigin({ clientX: 120, clientY: 80 } as MouseEvent, null, {
      width: 800,
      height: 600,
    })

    expect(origin).toEqual({ x: 120, y: 80 })
  })

  it('键盘触发时回退到按钮中心', () => {
    const anchor = {
      getBoundingClientRect: () => ({
        left: 200,
        top: 100,
        width: 40,
        height: 30,
      }),
    } as HTMLElement

    const origin = getRevealOrigin({ clientX: 0, clientY: 0 } as MouseEvent, anchor, {
      width: 800,
      height: 600,
    })

    expect(origin).toEqual({ x: 220, y: 115 })
  })

  it('无事件无按钮时回退到视口中心', () => {
    expect(getRevealOrigin(undefined, null, { width: 800, height: 600 })).toEqual({
      x: 400,
      y: 300,
    })
  })

  it('最大半径覆盖距离起点最远的视口角落', () => {
    const viewport = { width: 800, height: 600 }

    // 起点在左上：最远角是右下
    expect(maxRevealRadius({ x: 0, y: 0 }, viewport.width, viewport.height)).toBe(1000)
    // 起点在中心：四角等距
    expect(maxRevealRadius({ x: 400, y: 300 }, viewport.width, viewport.height)).toBe(500)
    // 起点在右上：最远角是左下
    expect(maxRevealRadius({ x: 800, y: 0 }, viewport.width, viewport.height)).toBe(1000)
  })
})

describe('theme mode isolation', () => {
  it('切换明暗不会写入配色持久化 key', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')

    // 主题 store 使用 'system-config'，明暗使用 'vueuse-color-scheme'；
    // 两者由不同实现管理，useThemeTransition 只操作后者。
    const { applyThemeMode } = useThemeTransition()
    applyThemeMode('dark')

    const writtenKeys = setItem.mock.calls.map(([key]) => key)

    expect(writtenKeys).not.toContain('system-config')
    setItem.mockRestore()
  })
})
