<script setup lang="ts">
import { ORGANIZATION_TYPE_COLOR_VAR } from '@/constants/rbac-labels'
import type { OrganizationType } from '@/services/types/rbac.type'
import { BookOpenIcon, Building2Icon, LandmarkIcon, UsersRoundIcon } from '@lucide/vue'
import type { Component } from 'vue'
import { computed } from 'vue'

/**
 * 组织层级图标
 *
 * 用不同图形表达学校/院系/专业/班级，颜色与类型徽标共用 --org-type-color，
 * 因此切换主题或明暗模式时图标和徽标会同步变化。
 */
const props = defineProps<{ type: OrganizationType }>()

const ICONS: Record<OrganizationType, Component> = {
  SCHOOL: Building2Icon,
  DEPARTMENT: LandmarkIcon,
  MAJOR: BookOpenIcon,
  CLASS: UsersRoundIcon,
}

const icon = computed(() => ICONS[props.type])
</script>

<template>
  <component
    :is="icon"
    :style="{ '--org-type-color': ORGANIZATION_TYPE_COLOR_VAR[type] }"
    class="org-type-icon size-3.5 shrink-0"
  />
</template>
