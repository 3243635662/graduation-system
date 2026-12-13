<script setup lang="ts">
import { Input } from '@/components/ui/input'
import { ref, watch } from 'vue'

const props = defineProps<{
  modelValue: string | number | null
  disabled?: boolean
  placeholder?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const draft = ref(props.modelValue === null ? '' : String(props.modelValue))

watch(
  () => props.modelValue,
  (value) => {
    draft.value = value === null ? '' : String(value)
  },
)

function currentValue(): string {
  return props.modelValue === null ? '' : String(props.modelValue)
}

function commit(): void {
  if (draft.value !== currentValue()) emit('update:modelValue', draft.value)
}

function revert(): void {
  draft.value = currentValue()
}
</script>

<template>
  <Input
    v-model="draft"
    class="h-8 px-2 text-sm"
    :disabled="disabled"
    :placeholder="placeholder"
    @blur="commit"
    @keydown.enter.prevent="commit"
    @keydown.esc.prevent="revert"
  />
</template>
