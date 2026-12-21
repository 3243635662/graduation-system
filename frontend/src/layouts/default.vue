<script setup lang="ts">
import AppBreadcrumb from '@/components/app-breadcrumb.vue'
import AppSidebar from '@/components/app-sidebar/index.vue'
import CommandMenuPanel from '@/components/command-menu-panel/index.vue'
import ThemePopover from '@/components/custom-theme/theme-popover.vue'
import LanguageChange from '@/components/language-change.vue'
import ToggleMode from '@/components/toggle-mode.vue'
import { Separator } from '@/components/ui/separator'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { SIDEBAR_COOKIE_NAME } from '@/components/ui/sidebar/utils'
import { cn } from '@/lib/utils'
import { useThemeStore } from '@/stores/theme'
import { useCookies } from '@vueuse/integrations/useCookies'
import { storeToRefs } from 'pinia'

const defaultOpen = useCookies([SIDEBAR_COOKIE_NAME])
const themeStore = useThemeStore()
const { contentLayout } = storeToRefs(themeStore)
</script>

<template>
  <SidebarProvider :default-open="defaultOpen.get(SIDEBAR_COOKIE_NAME)">
    <AppSidebar />
    <SidebarInset
      class="w-full min-w-0 max-w-full transition-[width] duration-200 ease-linear peer-data-[state=collapsed]:w-[calc(100%-var(--sidebar-width-icon)-1rem)] peer-data-[state=expanded]:w-[calc(100%-var(--sidebar-width))]"
    >
      <header
        class="sticky top-0 z-40 flex h-14 shrink-0 items-center gap-3 border-b border-border/70 bg-background/90 px-4 backdrop-blur-xl transition-[width,height] ease-linear sm:gap-4"
      >
        <SidebarTrigger class="-ml-1" />
        <Separator orientation="vertical" class="h-4" />
        <AppBreadcrumb />
        <div class="flex-1" />
        <div class="ml-auto flex items-center space-x-2">
          <CommandMenuPanel />
          <LanguageChange />
          <ToggleMode />
          <ThemePopover />
        </div>
      </header>

      <main
        :class="
          cn(
            'relative grow p-4 sm:p-5 lg:p-6',
            contentLayout === 'centered' ? 'container mx-auto' : '',
          )
        "
      >
        <router-view />
      </main>
    </SidebarInset>
  </SidebarProvider>
</template>
