<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { useThemeTransition } from '@/composables/use-theme-transition'
import { MoonIcon, SunIcon } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const { isDark, isAnimating, toggleTheme } = useThemeTransition()

const label = computed(() =>
  isDark() ? t('authShell.theme.toLight') : t('authShell.theme.toDark'),
)
</script>

<template>
  <Button
    variant="outline"
    size="icon-sm"
    :aria-label="label"
    :title="label"
    :disabled="isAnimating"
    @click="toggleTheme($event, $event.currentTarget as HTMLElement)"
  >
    <SunIcon class="rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
    <MoonIcon class="absolute rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
    <span class="sr-only">{{ label }}</span>
  </Button>
</template>
