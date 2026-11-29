<script setup lang="ts">
import StatusBadge from '@/components/status-badge.vue'
import { Badge } from '@/components/ui/badge'
import { ORGANIZATION_STATUS_LABEL } from '@/constants/rbac-labels'
import type { OrganizationStatus } from '@/services/types/rbac.type'

/**
 * 组织状态徽标
 *
 * 启用沿用通用成功色；停用使用基于 --destructive 的可读性校正配色，
 * 因为部分套系（如 blossom 暗色）的 destructive 明度极低，直接当文字色会看不清。
 * 文字与底色仍然都取自主题变量，因此 6 套主题与明暗模式会自动适配。
 */
withDefaults(
  defineProps<{
    status: OrganizationStatus
    compact?: boolean
  }>(),
  { compact: false },
)
</script>

<template>
  <StatusBadge
    v-if="status === 'ACTIVE'"
    :label="ORGANIZATION_STATUS_LABEL[status]"
    tone="success"
    :class="compact ? 'h-4 px-1 text-[10px]' : ''"
  />
  <Badge
    v-else
    variant="outline"
    class="organization-status-disabled border-transparent font-medium"
    :class="compact ? 'h-4 px-1 text-[10px]' : ''"
    :style="{ color: 'var(--status-disabled-fg)' }"
  >
    {{ ORGANIZATION_STATUS_LABEL[status] }}
  </Badge>
</template>
