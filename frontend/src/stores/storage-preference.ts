import { getStorageSettings, updateStorageSettings } from '@/services/api/settings.api'
import type { StorageProviderCode, StorageSettingsDto } from '@graduation/shared'
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

/**
 * 存储偏好（浏览器持久化）
 *
 * - 只缓存「希望使用的 Provider」，真实上传仍由后端决定；
 * - 启动时若浏览器偏好与后端不同且该 Provider 可用，自动同步到后端；
 * - 没有保存过偏好时不覆盖后端当前值，避免第一次访问把云端改成本地。
 */
export const useStoragePreferenceStore = defineStore(
  'storage-preference',
  () => {
    const provider = shallowRef<StorageProviderCode>('LOCAL')
    const hasPreference = ref(false)
    const settings = shallowRef<StorageSettingsDto | null>(null)
    const loading = ref(false)
    const saving = ref(false)

    let syncedThisSession = false

    async function load(): Promise<void> {
      loading.value = true
      try {
        const result = await getStorageSettings()
        settings.value = result
        provider.value = result.provider
      } finally {
        loading.value = false
      }
    }

    /** 登录后调用；只在有保存过偏好且与后端不同、且 Provider 可用时自动同步 */
    async function syncPreference(): Promise<void> {
      if (syncedThisSession) return
      syncedThisSession = true

      try {
        const server = await getStorageSettings()
        settings.value = server

        if (
          hasPreference.value &&
          provider.value !== server.provider &&
          server.availableProviders.includes(provider.value)
        ) {
          settings.value = await updateStorageSettings(provider.value)
          return
        }

        provider.value = server.provider
      } catch {
        // 权限不足或设置接口不可用时静默跳过，不阻断登录/首页
      }
    }

    async function setProvider(next: StorageProviderCode): Promise<void> {
      if (saving.value) return
      saving.value = true
      try {
        settings.value = await updateStorageSettings(next)
        provider.value = next
        hasPreference.value = true
      } finally {
        saving.value = false
      }
    }

    return {
      provider,
      hasPreference,
      settings,
      loading,
      saving,
      load,
      syncPreference,
      setProvider,
    }
  },
  {
    persist: {
      storage: typeof localStorage !== 'undefined' ? localStorage : undefined,
      pick: ['provider', 'hasPreference'],
    },
  },
)
