import { useAuthStore } from '@/stores/auth'
import type { Directive, DirectiveBinding } from 'vue'
import { watch, type WatchStopHandle } from 'vue'

/**
 * v-permission：按当前登录用户的权限码控制元素展示。
 *
 * 用法：
 *   v-permission="'graduation:thesis:create'"
 *   v-permission="['a', 'b']"   // 任一命中即可见
 *
 * 只做前端展示控制，真正的授权仍由后端在每次请求时校验。
 * 无权限时优先用 display:none + aria-hidden 隐藏，不移除 DOM，避免破坏组件内部状态。
 */
export type PermissionDirectiveValue = string | string[]

interface PermissionState {
  codes: string[]
  stop: WatchStopHandle
  originalDisplay: string
  originalAriaHidden: string | null
  hidden: boolean
}

const states = new WeakMap<HTMLElement, PermissionState>()

function normalizeCodes(value: PermissionDirectiveValue): string[] {
  if (typeof value === 'string') return value ? [value] : []
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
  }
  return []
}

function applyPermission(el: HTMLElement, state: PermissionState): void {
  const permissions = useAuthStore().user?.permissions ?? []
  const allowed = state.codes.length > 0 && state.codes.some((code) => permissions.includes(code))

  if (allowed) {
    if (state.hidden) {
      el.style.display = state.originalDisplay
      state.hidden = false
    }

    if (state.originalAriaHidden === null) el.removeAttribute('aria-hidden')
    else el.setAttribute('aria-hidden', state.originalAriaHidden)

    return
  }

  if (!state.hidden) state.hidden = true
  el.style.display = 'none'
  el.setAttribute('aria-hidden', 'true')
}

export const permission: Directive<HTMLElement, PermissionDirectiveValue> = {
  mounted(el, binding: DirectiveBinding<PermissionDirectiveValue>) {
    const state: PermissionState = {
      codes: normalizeCodes(binding.value),
      stop: () => {},
      originalDisplay: el.style.display,
      originalAriaHidden: el.getAttribute('aria-hidden'),
      hidden: false,
    }

    states.set(el, state)

    // 用户权限可能在登录后刷新（fetchMe / 静默刷新），这里持续跟随，不只在挂载时判断一次
    state.stop = watch(
      () => useAuthStore().user?.permissions,
      () => applyPermission(el, state),
      { immediate: true },
    )
  },

  updated(el, binding: DirectiveBinding<PermissionDirectiveValue>) {
    const state = states.get(el)

    if (!state) return

    state.codes = normalizeCodes(binding.value)
    applyPermission(el, state)
  },

  unmounted(el) {
    const state = states.get(el)

    if (!state) return

    state.stop()
    states.delete(el)
  },
}
