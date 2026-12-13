<script setup lang="ts">
import { useSidebar } from '@/components/ui/sidebar'
import { useSidebarConfigStore } from '@/stores/sidebar-config'

import NavTeamCollapsible from './nav-team-collapsible.vue'
import NavTeamGrouped from './nav-team-grouped.vue'
import NavTeamVercel from './nav-team-vercel.vue'
import type { NavGroup } from './types'

const { navMain, vercelNavMain } = defineProps<{
  navMain: NavGroup[]
  vercelNavMain: NavGroup[]
}>()

const { state, isMobile } = useSidebar()
const sidebarConfig = useSidebarConfigStore()

/**
 * 侧边栏收起时统一用折叠风格（带下拉菜单），因为窄栏里放不下分组/逐级导航。
 * 展开状态下按用户选择的菜单样式渲染。
 */
const effectiveMode = computed(() => {
  if (state.value === 'collapsed' && !isMobile.value) return 'collapsible'

  return sidebarConfig.navigationMode
})
</script>

<template>
  <NavTeamVercel v-if="effectiveMode === 'vercel'" :nav-main="vercelNavMain" />
  <NavTeamGrouped v-else-if="effectiveMode === 'grouped'" :nav-main="navMain" />
  <NavTeamCollapsible v-else :nav-main="navMain" />
</template>
