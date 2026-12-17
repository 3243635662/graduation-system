<script setup lang="ts">
/**
 * 可复用的通用附件上传字段。
 *
 * 支持点击选择与拖拽上传，内置类型/大小校验、上传中 / 成功 / 失败状态。
 * 只走 files.api 的通用附件端点（GENERAL_ATTACHMENT）；论文等业务文件
 * 由后续业务模块自行调用各自的授权接口，不在此放开用途参数。
 */
import { cn } from '@/lib/utils'
import { uploadFile, type UploadedFile } from '@/services/api/files.api'
import { CircleCheckIcon, Loader2Icon, TriangleAlertIcon, UploadIcon } from '@lucide/vue'
import { computed, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    accept?: string
    /** 单文件大小上限（MB） */
    maxSizeMb?: number
    disabled?: boolean
    label?: string
    class?: string
  }>(),
  {
    accept: '*/*',
    maxSizeMb: 50,
    disabled: false,
    label: '选择文件',
    class: '',
  },
)

const emit = defineEmits<{
  uploaded: [file: UploadedFile]
  failed: [error: Error]
}>()

const model = defineModel<UploadedFile | null>({ default: null })

type UploadStatus = 'idle' | 'uploading' | 'success' | 'error'

const fileInput = ref<HTMLInputElement | null>(null)
const isDragging = ref(false)
const status = ref<UploadStatus>('idle')
const errorMessage = ref('')
const selectedName = ref('')

const acceptEntries = computed(() =>
  props.accept
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean),
)

function matchesAccept(file: File): boolean {
  if (acceptEntries.value.length === 0 || acceptEntries.value.includes('*/*')) return true

  const name = file.name.toLowerCase()
  const mime = file.type.toLowerCase()

  return acceptEntries.value.some((entry) => {
    if (entry.startsWith('.')) return name.endsWith(entry)
    if (entry.endsWith('/*')) return mime.startsWith(entry.slice(0, -1))
    return mime === entry || name.endsWith(entry)
  })
}

async function upload(selected: File): Promise<void> {
  if (props.disabled || status.value === 'uploading') return

  errorMessage.value = ''

  if (!matchesAccept(selected)) {
    status.value = 'error'
    errorMessage.value = `文件类型不符合要求，仅支持 ${props.accept}`

    return
  }

  if (selected.size > props.maxSizeMb * 1024 * 1024) {
    status.value = 'error'
    errorMessage.value = `文件不能超过 ${props.maxSizeMb}MB`

    return
  }

  selectedName.value = selected.name
  status.value = 'uploading'

  try {
    const uploaded = await uploadFile(selected)

    model.value = uploaded
    status.value = 'success'
    emit('uploaded', uploaded)
  } catch (error) {
    const failure = error instanceof Error ? error : new Error('上传失败，请稍后重试')

    status.value = 'error'
    errorMessage.value = failure.message
    emit('failed', failure)
  }
}

function openPicker(): void {
  if (props.disabled || status.value === 'uploading') return

  fileInput.value?.click()
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]

  if (file) void upload(file)

  // 清空后允许再次选择同一个文件
  input.value = ''
}

function onDrop(event: DragEvent): void {
  isDragging.value = false
  if (props.disabled) return

  const file = event.dataTransfer?.files?.[0]

  if (file) void upload(file)
}

function onDragLeave(event: DragEvent): void {
  const currentTarget = event.currentTarget as HTMLElement | null
  const nextTarget = event.relatedTarget as Node | null

  if (currentTarget && nextTarget && currentTarget.contains(nextTarget)) return
  isDragging.value = false
}

const statusLabel: Record<typeof status.value, string> = {
  idle: '',
  uploading: '上传中…',
  success: '上传成功',
  error: '上传失败',
}
</script>

<template>
  <div :class="cn('space-y-2', props.class)">
    <input
      ref="fileInput"
      type="file"
      class="hidden"
      :accept="accept"
      :disabled="disabled"
      @change="onFileChange"
    />

    <div
      role="button"
      tabindex="0"
      :aria-disabled="disabled || status === 'uploading'"
      class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :class="[
        isDragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/40 bg-muted/20',
        disabled || status === 'uploading'
          ? 'cursor-not-allowed opacity-60'
          : 'hover:border-primary/60',
      ]"
      @click="openPicker"
      @keydown.enter.prevent="openPicker"
      @keydown.space.prevent="openPicker"
      @dragenter.prevent="isDragging = true"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="onDragLeave"
      @drop.prevent="onDrop"
    >
      <UploadIcon class="size-6 text-muted-foreground" />
      <p class="text-sm font-medium">{{ label }}</p>
      <p class="text-xs text-muted-foreground">点击选择或将文件拖到此处，最大 {{ maxSizeMb }}MB</p>
    </div>

    <div
      v-if="status === 'uploading'"
      class="h-2 w-full overflow-hidden rounded-full bg-primary/20"
      role="progressbar"
      aria-label="文件上传进度"
    >
      <div class="h-full w-full animate-pulse rounded-full bg-primary/70" />
    </div>

    <div
      v-if="status !== 'idle'"
      class="flex items-center gap-2 text-sm"
      :class="status === 'error' ? 'text-destructive' : 'text-muted-foreground'"
      :role="status === 'error' ? 'alert' : 'status'"
    >
      <CircleCheckIcon v-if="status === 'success'" class="size-4 shrink-0" />
      <TriangleAlertIcon v-else-if="status === 'error'" class="size-4 shrink-0" />
      <Loader2Icon v-else class="size-4 shrink-0 animate-spin" />
      <span class="min-w-0 truncate">{{ selectedName }} · {{ statusLabel[status] }}</span>
    </div>

    <p v-if="errorMessage" class="text-xs text-destructive">{{ errorMessage }}</p>
  </div>
</template>
