<script setup lang="ts">
import { Badge } from '@/components/ui/badge'
import type { StatusTone } from '@/constants/rbac-labels'
import { cn } from '@/lib/utils'

/**
 * 状态徽章
 *
 * 语义色调集中在一个地方维护，避免各页面自行硬编码颜色。
 * 使用低饱和底色 + 同色文字，符合管理后台的克制表达。
 */
withDefaults(
  defineProps<{
    label: string
    tone?: StatusTone
    /** sm：列表内联使用的紧凑胶囊；default：详情/卡片内的常规尺寸 */
    size?: 'sm' | 'default'
    class?: string
  }>(),
  {
    tone: 'neutral',
    size: 'default',
    class: '',
  },
)

const toneClass: Record<StatusTone, string> = {
  success: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
  info: 'bg-sky-500/12 text-sky-700 dark:text-sky-400',
  warning: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  danger: 'bg-destructive/12 text-destructive',
  neutral: 'bg-muted text-muted-foreground',
}

const sizeClass: Record<'sm' | 'default', string> = {
  sm: 'h-5 px-2 py-0 text-[11px] font-normal leading-none',
  default: '',
}
</script>

<template>
  <Badge
    variant="outline"
    :class="
      cn('border-transparent font-medium', toneClass[tone], sizeClass[size], $props.class)
    "
  >
    {{ label }}
  </Badge>
</template>
