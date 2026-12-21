<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { computed } from "vue"
import { cn } from "@/lib/utils"

const props = defineProps<{
  class?: HTMLAttributes["class"]
  errors?: Array<string | { message: string | undefined } | undefined>
  smooth?: boolean
}>()

const content = computed(() => {
  if (!props.errors || props.errors.length === 0)
    return null

  const uniqueErrors = [
    ...new Map(
      props.errors
        .filter(Boolean)
        .map((error) => {
          const message = typeof error === "string" ? error : error?.message
          return [message, error]
        }),
    ).values(),
  ]

  if (uniqueErrors.length === 1 && uniqueErrors[0]) {
    return typeof uniqueErrors[0] === "string" ? uniqueErrors[0] : uniqueErrors[0].message
  }

  return uniqueErrors.map(error => typeof error === "string" ? error : error?.message)
})
</script>

<template>
  <Transition
    :enter-active-class="smooth ? 'transition-[max-height,opacity,transform] duration-200 ease-out motion-reduce:transition-none' : ''"
    :enter-from-class="smooth ? 'max-h-0 -translate-y-1 opacity-0' : ''"
    :enter-to-class="smooth ? 'max-h-32 translate-y-0 opacity-100' : ''"
    :leave-active-class="smooth ? 'transition-[max-height,opacity,transform] duration-150 ease-in motion-reduce:transition-none' : ''"
    :leave-from-class="smooth ? 'max-h-32 translate-y-0 opacity-100' : ''"
    :leave-to-class="smooth ? 'max-h-0 -translate-y-1 opacity-0' : ''"
  >
    <div
      v-if="$slots.default || content"
      role="alert"
      data-slot="field-error"
      :class="
        cn(
          'text-destructive text-sm font-normal',
          smooth ? 'overflow-hidden' : '',
          props.class,
        )
      "
    >
      <slot v-if="$slots.default" />

      <template v-else-if="typeof content === 'string'">
        {{ content }}
      </template>

      <ul v-else-if="Array.isArray(content)" class="ml-4 flex list-disc flex-col gap-1">
        <li v-for="(error, index) in content" :key="index">
          {{ error }}
        </li>
      </ul>
    </div>
  </Transition>
</template>
