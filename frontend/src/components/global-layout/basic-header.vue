<script setup lang="ts">
import { cn } from '@/lib/utils'

import type { LayoutHeaderProps } from './types'

defineProps<LayoutHeaderProps>()
</script>

<template>
  <header
    :class="
      cn(
        'flex w-full min-w-0 flex-col justify-between gap-3 border-b border-border/60 py-3 md:flex-row md:items-end',
        sticky ? 'sticky top-14 z-40 bg-background/92 backdrop-blur-xl' : '',
      )
    "
  >
    <div class="min-w-0">
      <h1 class="text-2xl font-semibold tracking-tight md:text-[1.7rem]">
        {{ title }}
      </h1>
      <p v-if="description" class="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">
        {{ description }}
      </p>
    </div>

    <aside class="flex shrink-0 flex-wrap items-center gap-2">
      <slot name="actions" />
    </aside>
  </header>
</template>
