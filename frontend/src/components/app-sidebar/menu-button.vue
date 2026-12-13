<script setup lang="ts">
import type { SidebarMenuButtonVariants } from '@/components/ui/sidebar'
import { SidebarMenuButton } from '@/components/ui/sidebar'
import { ExternalLinkIcon } from '@lucide/vue'
import type { HTMLAttributes } from 'vue'

import type { NavSubItem } from './types'

const props = withDefaults(
  defineProps<{
    isActive: boolean
    tooltip?: string
    isExternalUrl?: boolean
    menu: NavSubItem
    size?: SidebarMenuButtonVariants['size']
    class?: HTMLAttributes['class']
  }>(),
  {
    size: 'default',
  },
)
</script>

<template>
  <SidebarMenuButton
    as-child
    :is-active="isActive"
    :tooltip="tooltip"
    :size="props.size"
    :class="props.class"
  >
    <a
      v-if="isExternalUrl"
      :href="menu.url"
      target="_blank"
      rel="noopener noreferrer"
      class="flex items-center gap-2"
    >
      <component :is="menu.icon" v-if="menu.icon" />
      <span>{{ menu.title }}</span>
      <ExternalLinkIcon class="w-4 h-4 ml-auto" />
    </a>

    <router-link v-else :to="menu.url!" class="flex items-center gap-2">
      <component :is="menu.icon" v-if="menu.icon" />
      <span>{{ menu.title }}</span>
    </router-link>
  </SidebarMenuButton>
</template>
