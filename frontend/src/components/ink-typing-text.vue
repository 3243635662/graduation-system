<script setup lang="ts">
/**
 * 水墨晕染式打字文字。
 *
 * 逐字包成 span 并用 --char-index 错开 30ms，动画本体由 index.css 的
 * ink-typing utility 提供；reduced-motion 下会直接显示全文。
 */
import type { CSSProperties } from 'vue'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    text: string
    as?: keyof HTMLElementTagNameMap
  }>(),
  { as: 'span' },
)

const chars = computed(() =>
  Array.from(props.text).map((char, index) => ({
    key: index,
    char: char === ' ' ? '\u00a0' : char,
    style: { '--char-index': index } as CSSProperties,
  })),
)
</script>

<template>
  <component :is="props.as" class="ink-typing" :aria-label="props.text">
    <span v-for="item in chars" :key="item.key" :style="item.style" aria-hidden="true">
      {{ item.char }}
    </span>
  </component>
</template>
