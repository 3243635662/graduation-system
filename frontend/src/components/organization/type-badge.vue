<script setup lang="ts">
import { Badge } from '@/components/ui/badge'
import { ORGANIZATION_TYPE_COLOR_VAR, ORGANIZATION_TYPE_LABEL } from '@/constants/rbac-labels'
import type { OrganizationType } from '@/services/types/rbac.type'

/**
 * 组织类型徽标
 *
 * 与层级图标共用 --org-type-color，颜色来自当前主题的 chart 色盘，
 * 并做亮/暗可读性校正；树内使用紧凑尺寸，表格与详情使用默认尺寸。
 */
withDefaults(
  defineProps<{
    type: OrganizationType
    compact?: boolean
  }>(),
  { compact: false },
)
</script>

<template>
  <Badge
    variant="outline"
    class="org-type-badge border-transparent"
    :class="compact ? 'h-4 shrink-0 px-1 text-[10px] font-normal' : 'font-normal'"
    :style="{
      '--org-type-color': ORGANIZATION_TYPE_COLOR_VAR[type],
      color: 'var(--org-type-fg)',
    }"
  >
    {{ ORGANIZATION_TYPE_LABEL[type] }}
  </Badge>
</template>
