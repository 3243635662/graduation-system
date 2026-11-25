<script setup lang="ts">
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { cn } from '@/lib/utils'
import { getFallbackAvatarCdnUrl } from '@/utils/avatar-cdn'
import type { HTMLAttributes } from 'vue'
import { ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    src?: string | null
    alt?: string
    fallback?: string
    class?: HTMLAttributes['class']
    imgClass?: HTMLAttributes['class']
    fallbackClass?: HTMLAttributes['class']
  }>(),
  {
    src: '',
    alt: '用户头像',
    fallback: 'U',
  },
)

const emit = defineEmits<{
  load: []
  error: []
}>()

const activeSrc = ref('')
const hasSwitchedCdn = ref(false)
const loadFailed = ref(false)

watch(
  () => props.src,
  (nextSrc) => {
    activeSrc.value = nextSrc?.trim() ?? ''
    hasSwitchedCdn.value = false
    loadFailed.value = false
  },
  { immediate: true },
)

function handleImageError(): void {
  if (!hasSwitchedCdn.value) {
    const fallbackUrl = getFallbackAvatarCdnUrl(activeSrc.value)
    if (fallbackUrl && fallbackUrl !== activeSrc.value) {
      hasSwitchedCdn.value = true
      activeSrc.value = fallbackUrl
      return
    }
  }

  loadFailed.value = true
  emit('error')
}

function handleImageLoad(): void {
  loadFailed.value = false
  emit('load')
}
</script>

<template>
  <Avatar :class="props.class">
    <img
      v-if="activeSrc && !loadFailed"
      :src="activeSrc"
      :alt="alt"
      :class="cn('aspect-square size-full object-cover', imgClass)"
      @error="handleImageError"
      @load="handleImageLoad"
    />
    <AvatarFallback v-else :class="fallbackClass">
      <slot name="fallback">{{ fallback }}</slot>
    </AvatarFallback>
  </Avatar>
</template>
