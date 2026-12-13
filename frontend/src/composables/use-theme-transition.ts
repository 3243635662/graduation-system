import { useColorMode, usePreferredDark } from '@vueuse/core'
import { nextTick, shallowRef } from 'vue'

/**
 * 全站统一的明暗主题切换入口。
 *
 * 只切换 ThemeMode（light/dark），不触碰 ThemePalette（六套配色）与任何持久化状态：
 * - 明暗由 VueUse useColorMode 管理，配色由 Pinia useThemeStore 管理，二者互不影响；
 * - 圆形扩散使用 View Transition API，所有入口共用这一份实现；
 * - 不支持 View Transition / reduced-motion 时直接切换，主题状态始终正确。
 */

/** 动画参数集中配置，便于统一调节 */
export const THEME_TRANSITION = {
  duration: 1000,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
} as const

export interface RevealOrigin {
  x: number
  y: number
}

/** 从最远视口角落计算覆盖半径，确保圆形完整铺满页面 */
export function maxRevealRadius(origin: RevealOrigin, width: number, height: number): number {
  return Math.hypot(Math.max(origin.x, width - origin.x), Math.max(origin.y, height - origin.y))
}

/**
 * 计算扩散起点：优先真实指针坐标，其次按钮中心，最后视口中心。
 * 键盘触发时 event.clientX/Y 为 0，因此用按钮中心回退。
 */
export function getRevealOrigin(
  event: MouseEvent | PointerEvent | undefined,
  anchor: HTMLElement | null,
  viewport: { width: number; height: number } = {
    width: typeof window === 'undefined' ? 0 : window.innerWidth,
    height: typeof window === 'undefined' ? 0 : window.innerHeight,
  },
): RevealOrigin {
  if (event && (event.clientX !== 0 || event.clientY !== 0)) {
    return { x: event.clientX, y: event.clientY }
  }

  if (anchor) {
    const rect = anchor.getBoundingClientRect()

    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  }

  return { x: viewport.width / 2, y: viewport.height / 2 }
}

export function useThemeTransition() {
  const mode = useColorMode()
  const preferredDark = usePreferredDark()
  const isAnimating = shallowRef(false)

  /** 实际生效的明暗：跟随系统时取系统偏好 */
  const isDark = () => mode.value === 'dark' || (mode.value === 'auto' && preferredDark.value)

  function supportsTransition(): boolean {
    return (
      typeof document !== 'undefined' &&
      typeof document.startViewTransition === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  }

  /** 直接改状态，不播动画；配色与持久化完全不受影响 */
  function applyThemeMode(next: 'light' | 'dark'): void {
    mode.value = next
  }

  /**
   * 设置明确明暗并播放圆形扩散。
   *
   * 动画失败时不回滚主题：状态在 updateCallback 中已提交，
   * transition.ready 被拒绝只影响视觉，不影响最终模式。
   */
  async function setThemeMode(
    next: 'light' | 'dark',
    event?: MouseEvent | PointerEvent,
    anchor: HTMLElement | null = null,
  ): Promise<void> {
    if (isAnimating.value || isDark() === (next === 'dark')) {
      if (!isAnimating.value) applyThemeMode(next)

      return
    }

    if (!supportsTransition()) {
      applyThemeMode(next)

      return
    }

    isAnimating.value = true

    const origin = getRevealOrigin(event, anchor)
    const radius = maxRevealRadius(origin, window.innerWidth, window.innerHeight)

    const transition = document.startViewTransition(async () => {
      applyThemeMode(next)
      // Vue 响应式更新 dom.class 后再让浏览器截图
      await nextTick()
    })

    try {
      await transition.ready

      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${origin.x}px ${origin.y}px)`,
            `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
          ],
        },
        {
          duration: THEME_TRANSITION.duration,
          easing: THEME_TRANSITION.easing,
          pseudoElement: '::view-transition-new(root)',
        },
      )
    } catch {
      // 动画被跳过或中断：主题已提交，保持现状
    } finally {
      isAnimating.value = false
    }
  }

  /** 点击切换：按当前实际明暗决定目标模式 */
  async function toggleTheme(
    event?: MouseEvent | PointerEvent,
    anchor: HTMLElement | null = null,
  ): Promise<void> {
    await setThemeMode(isDark() ? 'light' : 'dark', event, anchor)
  }

  return { isDark, isAnimating, setThemeMode, toggleTheme, applyThemeMode, getRevealOrigin }
}
