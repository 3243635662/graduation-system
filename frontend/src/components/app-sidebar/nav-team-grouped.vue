<script setup lang="ts">
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/ui/sidebar'
import { isExternalUrl } from '@/utils/is-external-url'
import { ChevronRightIcon, ExternalLinkIcon } from '@lucide/vue'

import MenuButton from './menu-button.vue'
import type { NavGroup, NavItem, NavSubItem } from './types'

const { navMain } = defineProps<{
  navMain: NavGroup[]
}>()

const route = useRoute()

/** 递归判断菜单树里是否命中当前路由 */
function menuHasPath(menu: NavSubItem, path: string): boolean {
  if (menu.url === path) return true

  return !!menu.items?.some((item) => menuHasPath(item, path))
}

/** 当前路由所在分组 */
function groupIsActive(group: NavGroup): boolean {
  return group.items.some((menu) => menuHasPath(menu, route.path))
}

function isActive(menu: NavItem): boolean {
  return menuHasPath(menu, route.path)
}

/** 分组展开状态：当前路由所在分组默认展开 */
const openGroups = reactive<Record<string, boolean>>(
  Object.fromEntries(navMain.map((group) => [group.title, groupIsActive(group)])),
)

/** 路由变化时自动展开目标分组，并把当前项滚进可视区域 */
watch(
  () => route.path,
  async () => {
    const activeGroup = navMain.find((group) => groupIsActive(group))
    if (activeGroup) openGroups[activeGroup.title] = true

    await nextTick()
    document
      .querySelector('[data-sidebar="content"] [data-active="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <SidebarGroup v-for="group in navMain" :key="group.title" as-child>
    <Collapsible v-model:open="openGroups[group.title]" class="group/category">
      <!-- shadcn 标准组合：SidebarGroupLabel as-child 包 CollapsibleTrigger -->
      <SidebarGroupLabel as-child class="text-sm font-semibold text-sidebar-foreground">
        <CollapsibleTrigger
          class="group/label w-full gap-2 text-left hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <component :is="group.icon" v-if="group.icon" />
          <span class="truncate">{{ group.title }}</span>
          <ChevronRightIcon
            class="ml-auto transition-transform duration-200 group-data-[state=open]/category:rotate-90"
          />
        </CollapsibleTrigger>
      </SidebarGroupLabel>

      <CollapsibleContent class="sidebar-collapsible-content">
        <SidebarGroupContent>
          <SidebarMenu>
            <template v-for="menu in group.items" :key="menu.title">
              <SidebarMenuItem v-if="!menu.items">
                <MenuButton
                  size="sm"
                  class="text-sidebar-foreground/70"
                  :is-active="isActive(menu)"
                  :tooltip="menu.title"
                  :is-external-url="isExternalUrl(menu.url)"
                  :menu="menu as NavItem"
                />
              </SidebarMenuItem>

              <SidebarMenuItem v-else>
                <!-- shadcn 标准组合：Collapsible 包住 SidebarMenuButton + SidebarMenuSub -->
                <Collapsible :default-open="isActive(menu)" class="group/collapsible">
                  <CollapsibleTrigger as-child>
                    <SidebarMenuButton
                      size="sm"
                      class="text-sidebar-foreground/70"
                      :tooltip="menu.title"
                    >
                      <component :is="menu.icon" v-if="menu.icon" />
                      <span>{{ menu.title }}</span>
                      <ChevronRightIcon
                        class="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90"
                      />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent class="sidebar-collapsible-content">
                    <SidebarMenuSub>
                      <SidebarMenuSubItem v-for="subItem in menu.items" :key="subItem.title">
                        <SidebarMenuSubButton
                          as-child
                          size="sm"
                          class="text-sidebar-foreground/60"
                          :is-active="isActive(subItem as NavItem)"
                        >
                          <a
                            v-if="isExternalUrl(subItem?.url)"
                            :href="subItem?.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="flex items-center gap-2"
                          >
                            <component :is="subItem.icon" v-if="subItem.icon" />
                            <span>{{ subItem.title }}</span>
                            <ExternalLinkIcon class="ml-auto size-4" />
                          </a>
                          <router-link v-else :to="subItem?.url || '/'">
                            <component :is="subItem.icon" v-if="subItem.icon" />
                            <span>{{ subItem.title }}</span>
                          </router-link>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </Collapsible>
              </SidebarMenuItem>
            </template>
          </SidebarMenu>
        </SidebarGroupContent>
      </CollapsibleContent>
    </Collapsible>
  </SidebarGroup>
</template>
