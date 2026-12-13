<script setup lang="ts">
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { useThemeTransition } from '@/composables/use-theme-transition'
import { MoonIcon, SunIcon, SunMoonIcon } from '@lucide/vue'
import { useColorMode } from '@vueuse/core'

import CommandItemHasIcon from './command-item-has-icon.vue'

defineEmits<{
  click: []
}>()

const mode = useColorMode()
const { setThemeMode, isAnimating } = useThemeTransition()

/** 明/暗选项走统一圆形扩散；跟随系统为模式设定，不改变明暗，直接切换 */
function selectLight(event: MouseEvent) {
  if (!isAnimating.value) void setThemeMode('light', event, event.currentTarget as HTMLElement)
}

function selectDark(event: MouseEvent) {
  if (!isAnimating.value) void setThemeMode('dark', event, event.currentTarget as HTMLElement)
}
</script>

<template>
  <CommandGroup heading="Theme">
    <CommandItem value="light" @click="(selectLight($event), $emit('click'))">
      <CommandItemHasIcon name="Light" :icon="SunIcon" />
    </CommandItem>
    <CommandItem value="dark" @click="(selectDark($event), $emit('click'))">
      <CommandItemHasIcon name="Dark" :icon="MoonIcon" />
    </CommandItem>
    <CommandItem value="system" @click="((mode = 'auto'), $emit('click'))">
      <CommandItemHasIcon name="System" :icon="SunMoonIcon" />
    </CommandItem>
  </CommandGroup>
</template>
