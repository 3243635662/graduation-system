<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { MoonIcon, SunIcon } from '@lucide/vue'
import { useColorMode, usePreferredDark } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const mode = useColorMode()
const preferredDark = usePreferredDark()

/** 实际生效的明暗状态：跟随系统时以系统偏好为准 */
const isDark = computed(
  () => mode.value === 'dark' || (mode.value === 'auto' && preferredDark.value),
)

const label = computed(() =>
  isDark.value ? t('authShell.theme.toLight') : t('authShell.theme.toDark'),
)

/** 直接点击在白天/黑夜之间切换，不再弹出三选一菜单 */
function toggleMode(): void {
  mode.value = isDark.value ? 'light' : 'dark'
}
</script>

<template>
  <Button variant="outline" size="icon-sm" :aria-label="label" :title="label" @click="toggleMode">
    <SunIcon class="rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
    <MoonIcon class="absolute rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
    <span class="sr-only">{{ label }}</span>
  </Button>
</template>
