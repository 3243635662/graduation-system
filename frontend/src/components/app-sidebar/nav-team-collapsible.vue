<script setup lang="ts">
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
  useSidebar,
} from '@/components/ui/sidebar'
import { isExternalUrl } from '@/utils/is-external-url'
import { ChevronRightIcon, ExternalLinkIcon } from '@lucide/vue'

import MenuButton from './menu-button.vue'
import type { NavGroup, NavItem, NavSubItem } from './types'

const { navMain } = defineProps<{
  navMain: NavGroup[]
}>()

const route = useRoute()
const { state, isMobile } = useSidebar()

/** 递归判断菜单树里是否命中当前路由 */
function menuHasPath(menu: NavSubItem, path: string): boolean {
  if (menu.url === path) return true

  return !!menu.items?.some((item) => menuHasPath(item, path))
}

function isActive(menu: NavItem): boolean {
  return menuHasPath(menu, route.path)
}

/** 子菜单展开状态：当前路由所在项默认展开 */
const openMenus = reactive<Record<string, boolean>>({})
for (const group of navMain) {
  for (const menu of group.items) {
    if (menu.items) openMenus[menu.title] = menuHasPath(menu, route.path)
  }
}

/** 路由变化时自动展开目标子菜单，并把当前项滚进可视区域 */
watch(
  () => route.path,
  async () => {
    for (const group of navMain) {
      for (const menu of group.items) {
        if (menu.items && menuHasPath(menu, route.path)) openMenus[menu.title] = true
      }
    }

    await nextTick()
    document
      .querySelector('[data-sidebar="content"] [data-active="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <SidebarGroup v-for="group in navMain" :key="group.title">
    <SidebarGroupLabel>{{ group.title }}</SidebarGroupLabel>

    <SidebarGroupContent>
      <SidebarMenu>
        <template v-for="menu in group.items" :key="menu.title">
          <SidebarMenuItem v-if="!menu.items">
            <MenuButton
              :is-active="isActive(menu)"
              :tooltip="menu.title"
              :is-external-url="isExternalUrl(menu.url)"
              :menu="menu as NavItem"
            />
          </SidebarMenuItem>

          <SidebarMenuItem v-else>
            <!-- 展开态：shadcn 标准 Collapsible 菜单项 -->
            <Collapsible
              v-if="state !== 'collapsed' || isMobile"
              v-model:open="openMenus[menu.title]"
              class="group/collapsible"
            >
              <CollapsibleTrigger as-child>
                <SidebarMenuButton :is-active="isActive(menu)" :tooltip="menu.title">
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
                    <SidebarMenuSubButton as-child :is-active="isActive(subItem as NavItem)">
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

            <!-- 收起态：DropdownMenu 展示子项 -->
            <DropdownMenu v-else>
              <DropdownMenuTrigger as-child>
                <SidebarMenuButton :tooltip="menu.title">
                  <component :is="menu.icon" v-if="menu.icon" />
                  <span>{{ menu.title }}</span>
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="right">
                <DropdownMenuLabel>{{ menu.title }}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem v-for="subItem in menu.items" :key="subItem.title" as-child>
                  <MenuButton
                    :is-active="isActive(subItem as NavItem)"
                    :tooltip="subItem.title"
                    :is-external-url="isExternalUrl(subItem?.url)"
                    :menu="subItem as NavItem"
                  />
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </template>
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>
</template>
