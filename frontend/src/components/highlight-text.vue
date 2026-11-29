<script setup lang="ts">
import { splitHighlight } from '@/lib/highlight'
import { cn } from '@/lib/utils'
import type { HTMLAttributes } from 'vue'

/**
 * 关键词高亮文本
 *
 * 只负责把命中片段包成 <mark>，字体、颜色、截断由调用方通过 class 透传，
 * 根元素是 span，因此文本类列表和等宽编码都能直接复用。
 */
const props = withDefaults(
  defineProps<{
    text: string
    keyword?: string
    markClass?: HTMLAttributes['class']
  }>(),
  { keyword: '', markClass: '' },
)

const DEFAULT_MARK_CLASS = 'rounded-sm bg-amber-200/70 px-0.5 text-inherit dark:bg-amber-400/30'
</script>

<template>
  <span>
    <template v-for="(segment, index) in splitHighlight(props.text, props.keyword)" :key="index">
      <mark v-if="segment.hit" :class="cn(DEFAULT_MARK_CLASS, props.markClass)">{{
        segment.text
      }}</mark>
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>
</template>
