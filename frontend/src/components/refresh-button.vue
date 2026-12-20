<script setup lang="ts">
/**
 * 全站统一的刷新按钮。
 *
 * 默认采用「学生档案 / 账号管理」的描边按钮样式：
 * 图标 + 文案，手动刷新时旋转反馈，加载中或禁用时不可重复点击。
 */
import { Button, type ButtonVariants } from '@/components/ui/button'
import { RefreshCwIcon } from '@lucide/vue'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    label?: string
    disabled?: boolean
    loading?: boolean
    size?: ButtonVariants['size']
    title?: string
  }>(),
  {
    label: '刷新',
    disabled: false,
    loading: false,
  },
)

const emit = defineEmits<{
  click: [event: MouseEvent]
}>()

const isDisabled = computed(() => props.disabled || props.loading)
</script>

<template>
  <Button
    type="button"
    variant="outline"
    :size="size"
    :disabled="isDisabled"
    :title="title ?? label"
    @click="emit('click', $event)"
  >
    <RefreshCwIcon :class="loading && 'animate-spin'" aria-hidden="true" />
    <span>{{ label }}</span>
  </Button>
</template>
