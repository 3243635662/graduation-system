<script setup lang="ts">
import { animate } from 'motion-v'
import { onMounted, onUnmounted, useTemplateRef } from 'vue'

import BasicHeader from './basic-header.vue'
import type { LayoutHeaderProps } from './types'

defineProps<LayoutHeaderProps>()

const pageContent = useTemplateRef<HTMLElement>('pageContent')
let pageEntrance: ReturnType<typeof animate> | undefined

onMounted(() => {
  if (!pageContent.value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  pageEntrance = animate(
    pageContent.value,
    { opacity: [0, 1], y: [8, 0] },
    { duration: 0.26, ease: [0.2, 0, 0, 1] },
  )
})

onUnmounted(() => pageEntrance?.stop())
</script>

<template>
  <div class="min-w-0">
    <BasicHeader :title="title" :description="description" :sticky="sticky">
      <template #actions>
        <slot name="actions" />
      </template>
    </BasicHeader>

    <section
      ref="pageContent"
      v-auto-animate="{ duration: 180, easing: 'ease-out' }"
      class="w-full min-w-0 space-y-4 py-4"
    >
      <slot />
    </section>
  </div>
</template>
