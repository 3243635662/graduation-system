<script setup lang="ts">
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { resolveHeaderBreadcrumbs } from '@/lib/breadcrumb'
import { useMenuStore } from '@/stores/menu'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()
const menuStore = useMenuStore()
const { menuTree } = storeToRefs(menuStore)

const items = computed(() => resolveHeaderBreadcrumbs(menuTree.value, route.path, route.query.view))
</script>

<template>
  <Breadcrumb v-if="items.length > 0" class="hidden md:flex min-w-0">
    <BreadcrumbList class="flex-nowrap">
      <template v-for="(item, index) in items" :key="`${item.title}-${index}`">
        <BreadcrumbItem class="min-w-0">
          <BreadcrumbLink v-if="item.to && index < items.length - 1" as-child>
            <router-link :to="item.to" class="truncate">
              {{ item.title }}
            </router-link>
          </BreadcrumbLink>
          <BreadcrumbPage v-else-if="index === items.length - 1" class="truncate font-medium">
            {{ item.title }}
          </BreadcrumbPage>
          <span v-else class="truncate text-muted-foreground">
            {{ item.title }}
          </span>
        </BreadcrumbItem>
        <BreadcrumbSeparator v-if="index < items.length - 1" />
      </template>
    </BreadcrumbList>
  </Breadcrumb>
</template>
