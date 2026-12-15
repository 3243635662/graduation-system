<script setup lang="ts">
import Loading from '@/components/loading.vue'
import { Toaster } from '@/components/ui/sonner'
import { useSystemTheme } from '@/composables/use-system-theme'
import { useAuthStore } from '@/stores/auth'
import { useStoragePreferenceStore } from '@/stores/storage-preference'
import { envError } from '@/utils/env'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { z } from 'zod'

const { t } = useI18n()
const authStore = useAuthStore()
const storagePreference = useStoragePreferenceStore()

useSystemTheme()

// 仅在具备系统设置权限时，把浏览器保存的存储偏好同步到后端
watch(
  () => authStore.user?.permissions.join('|'),
  () => {
    if (authStore.user?.permissions.includes('system:setting:update')) {
      void storagePreference.syncPreference()
    }
  },
  { immediate: true },
)

onMounted(() => {
  if (envError) {
    const flattenError = z.flattenError(envError)
    toast.error(t('envError'), {
      description: h(
        'pre',
        { class: 'mt-2 rounded-md bg-muted p-4 text-wrap' },
        h('code', { class: 'text-foreground' }, JSON.stringify(flattenError, null, 2)),
      ),
      duration: 10000,
    })
  }
})
</script>

<template>
  <Toaster />

  <Suspense>
    <router-view v-slot="{ Component }">
      <component :is="Component" />
    </router-view>

    <template #fallback>
      <Loading />
    </template>
  </Suspense>
</template>
