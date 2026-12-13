<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useThemeTransition } from '@/composables/use-theme-transition'
import { SELECTED_OPTION_CLASS } from '@/constants/themes'
import { MoonIcon, SunIcon, SunMoonIcon } from '@lucide/vue'
import type { BasicColorSchema } from '@vueuse/core'
import { useColorMode } from '@vueuse/core'
import type { Component } from 'vue'

const mode = useColorMode()
const { setThemeMode, isAnimating } = useThemeTransition()

const colorModes: {
  colorMode: BasicColorSchema
  icon: Component
  label: string
}[] = [
  { colorMode: 'light', icon: SunIcon, label: 'theme.day' },
  { colorMode: 'dark', icon: MoonIcon, label: 'theme.night' },
  { colorMode: 'auto', icon: SunMoonIcon, label: 'theme.system' },
]

/** 明/暗按钮走统一圆形扩散；跟随系统是模式设定，保持直接切换 */
function setColorMode(colorMode: BasicColorSchema, event: MouseEvent) {
  if (colorMode === 'auto') {
    mode.value = 'auto'
    return
  }

  if (!isAnimating.value) {
    void setThemeMode(colorMode, event, event.currentTarget as HTMLElement)
  }
}
</script>

<template>
  <div class="space-y-1.5 pt-6">
    <Label for="radius" class="text-xs">
      {{ $t('theme.mode') }}
    </Label>
    <div class="grid grid-cols-3 gap-2 py-1.5">
      <Button
        v-for="item in colorModes"
        :key="item.colorMode"
        variant="outline"
        class="justify-center items-center h-8 px-3"
        :class="item.colorMode === mode ? SELECTED_OPTION_CLASS : ''"
        :disabled="isAnimating && item.colorMode !== 'auto'"
        @click="setColorMode(item.colorMode, $event)"
      >
        <component :is="item.icon" />
        <span class="text-xs">{{ $t(item.label) }}</span>
      </Button>
    </div>
  </div>
</template>
