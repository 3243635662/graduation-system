import { getCaptchaStatus } from '@/services/api/settings.api'
import { defineStore } from 'pinia'
import { ref } from 'vue'

/**
 * 全局行为验证码开关状态。
 *
 * 默认启用（后端失败关闭策略）：公开状态接口读取失败时仍按启用处理，
 * 由后端按真实开关判定是否核验票据。
 */
export const useCaptchaSettingsStore = defineStore('captcha-settings', () => {
  const enabled = ref(true)
  const loaded = ref(false)
  const loading = ref(false)

  let loadedAt = 0
  let pending: Promise<void> | null = null

  async function load(force = false): Promise<void> {
    const fresh = loaded.value && Date.now() - loadedAt < 10_000

    if (fresh && !force) return
    if (pending) return pending

    loading.value = true
    pending = getCaptchaStatus()
      .then((result) => {
        enabled.value = result.enabled
        loaded.value = true
        loadedAt = Date.now()
      })
      .catch(() => {
        // 读取失败时保持现有值（首次失败默认启用），不阻断登录/注册流程
      })
      .finally(() => {
        loading.value = false
        pending = null
      })

    return pending
  }

  /** 操作前读取最新开关状态；未加载或缓存过期时会先请求一次 */
  async function isEnabled(): Promise<boolean> {
    await load()

    return enabled.value
  }

  /** 设置页保存成功后同步本地缓存 */
  function setEnabled(value: boolean): void {
    enabled.value = value
    loaded.value = true
    loadedAt = Date.now()
  }

  return { enabled, loaded, loading, load, isEnabled, setEnabled }
})
