<script setup lang="ts">
/**
 * 批量邮件发送对话框（全站通用）。
 *
 * 与学生激活码批量发送等场景共用：打开后点发送 → 纸飞机飞出 →
 * 信封开合 + 统计结果 → 环形倒计时重发。组件不写死任何业务接口，
 * 通过 `send` 事件把请求交给父级，结果由 `result` prop 回传展示。
 */
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'

export interface MailBatchResult {
  total: number
  sent: number
  failed: number
}

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    description?: string
    sending?: boolean
    result?: MailBatchResult | null
    cooldown?: number
    sendLabel?: string
    successTitle?: string
    resendLabel?: string
    waitLabel?: string
    doneLabel?: string
  }>(),
  {
    title: '批量发送邮件',
    description: '将向授权范围内的学生发送邮件。',
    sending: false,
    result: null,
    cooldown: 20,
    sendLabel: '开始发送',
    successTitle: '发送完成',
    resendLabel: '重新发送',
    waitLabel: '__SECONDS__ 秒后重发',
    doneLabel: '完成',
  },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  send: []
}>()

const phase = shallowRef<'idle' | 'sending' | 'done'>('idle')
const secondsLeft = shallowRef(0)
const ready = shallowRef(false)

const rootEl = ref<HTMLElement | null>(null)
const planeEl = ref<HTMLElement | null>(null)
const actionBtn = ref<HTMLElement | null>(null)

let cooldownTimer: ReturnType<typeof setInterval> | null = null
let stateTimer: ReturnType<typeof setTimeout> | null = null

const RING_CIRCUMFERENCE = 62.8
const ringOffset = computed(() =>
  secondsLeft.value === 0
    ? '0'
    : (RING_CIRCUMFERENCE * (1 - secondsLeft.value / props.cooldown)).toFixed(1),
)
const waitText = computed(() =>
  secondsLeft.value > 0
    ? props.waitLabel.replace('__SECONDS__', String(secondsLeft.value))
    : props.resendLabel,
)
const prefersReduced = computed(
  () =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
)

function clearTimers(): void {
  if (cooldownTimer) {
    clearInterval(cooldownTimer)
    cooldownTimer = null
  }
  if (stateTimer) {
    clearTimeout(stateTimer)
    stateTimer = null
  }
}

function startCooldown(): void {
  if (cooldownTimer) clearInterval(cooldownTimer)
  secondsLeft.value = props.cooldown
  ready.value = false

  cooldownTimer = setInterval(() => {
    secondsLeft.value -= 1

    if (secondsLeft.value <= 0) {
      secondsLeft.value = 0
      ready.value = true
      if (cooldownTimer) clearInterval(cooldownTimer)
      cooldownTimer = null
    }
  }, 1000)
}

function flyPlane(): void {
  if (prefersReduced.value || !planeEl.value || !rootEl.value || !actionBtn.value) return

  const box = rootEl.value.getBoundingClientRect()
  const from = (actionBtn.value as HTMLElement).getBoundingClientRect()
  const x = from.left + from.width / 2 - box.left - box.width / 2
  const y = from.top + from.height / 2 - box.top - box.height / 2

  planeEl.value.animate(
    [
      { opacity: 0, transform: `translate(${x}px, ${y}px) rotate(10deg) scale(.6)` },
      {
        opacity: 1,
        transform: `translate(${x + 10}px, ${y - 18}px) rotate(-6deg) scale(1.1)`,
        offset: 0.2,
      },
      {
        opacity: 1,
        transform: `translate(${x + 70}px, ${y - 70}px) rotate(-18deg) scale(1)`,
        offset: 0.6,
      },
      { opacity: 0, transform: `translate(${x + 150}px, ${y - 150}px) rotate(-30deg) scale(.55)` },
    ],
    { duration: 1000, easing: 'cubic-bezier(.3,.1,.4,1)' },
  )
}

function handleSend(): void {
  if (props.sending || phase.value === 'sending') return

  phase.value = 'sending'
  flyPlane()

  // 乐观进入完成态，父级请求失败时可用 markFailed() 回滚
  stateTimer = setTimeout(
    () => {
      phase.value = 'done'
      startCooldown()
    },
    prefersReduced.value ? 0 : 420,
  )

  emit('send')
}

/** 父级请求失败时调用：回到空闲态 */
function markFailed(): void {
  clearTimers()
  phase.value = 'idle'
  ready.value = false
  secondsLeft.value = 0
}

function handleOpenChange(value: boolean): void {
  emit('update:open', value)
  if (!value) clearTimers()
}

watch(
  () => props.open,
  (open) => {
    if (!open) {
      clearTimers()
      phase.value = 'idle'
      ready.value = false
      secondsLeft.value = 0
    }
  },
)

onBeforeUnmount(clearTimers)

defineExpose({ markFailed })
</script>

<template>
  <Dialog :open="open" @update:open="handleOpenChange">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>{{ description }}</DialogDescription>
      </DialogHeader>

      <div
        ref="rootEl"
        class="relative flex min-h-[220px] flex-col items-center justify-center py-2"
      >
        <template v-if="phase === 'idle'">
          <div class="flex flex-col items-center gap-2 text-center">
            <div class="flex size-16 items-center justify-center rounded-2xl bg-primary/10">
              <svg class="size-9 overflow-visible" viewBox="0 0 72 60" aria-hidden="true">
                <rect class="fill-primary/20" x="6" y="16" width="60" height="40" rx="6" />
                <g class="animate-mail-letter">
                  <rect
                    class="fill-background stroke-border"
                    x="14"
                    y="6"
                    width="44"
                    height="34"
                    rx="4"
                    stroke-width="1"
                  />
                  <path
                    class="stroke-muted-foreground/60"
                    d="M21 15h22M21 21h30M21 27h18"
                    stroke-width="2"
                    stroke-linecap="round"
                  />
                </g>
                <path
                  class="fill-primary/30"
                  d="M6 22v28a6 6 0 0 0 6 6h48a6 6 0 0 0 6-6V22L38.6 40.6a4.5 4.5 0 0 1-5.2 0z"
                />
                <path
                  class="fill-primary/40 origin-[36px_16px] animate-mail-flap"
                  d="M8 17.5c-1.2-.9-.6-1.5.9-1.5h54.2c1.5 0 2.1.6.9 1.5L38.4 37a4 4 0 0 1-4.8 0z"
                />
              </svg>
            </div>
            <p class="mt-1 text-sm font-medium">准备就绪</p>
            <p class="text-xs text-muted-foreground">点击下方按钮开始发送</p>
          </div>
        </template>

        <template v-else>
          <svg class="h-[60px] w-[72px] overflow-visible" viewBox="0 0 72 60" aria-hidden="true">
            <rect class="fill-primary/20" x="6" y="16" width="60" height="40" rx="6" />
            <g class="animate-mail-letter">
              <rect
                class="fill-background stroke-border"
                x="14"
                y="6"
                width="44"
                height="34"
                rx="4"
                stroke-width="1"
              />
              <path
                class="stroke-muted-foreground/60"
                d="M21 15h22M21 21h30M21 27h18"
                stroke-width="2"
                stroke-linecap="round"
              />
            </g>
            <path
              class="fill-primary/30"
              d="M6 22v28a6 6 0 0 0 6 6h48a6 6 0 0 0 6-6V22L38.6 40.6a4.5 4.5 0 0 1-5.2 0z"
            />
            <path
              class="fill-primary/40 origin-[36px_16px] animate-mail-flap"
              d="M8 17.5c-1.2-.9-.6-1.5.9-1.5h54.2c1.5 0 2.1.6.9 1.5L38.4 37a4 4 0 0 1-4.8 0z"
            />
          </svg>

          <p class="mt-3 text-base font-semibold">{{ successTitle }}</p>

          <div v-if="result" class="mt-3 grid w-full grid-cols-3 gap-2">
            <div class="rounded-lg bg-muted/60 p-2 text-center">
              <div class="text-lg font-bold tabular-nums">{{ result.total }}</div>
              <div class="text-[10px] text-muted-foreground">待发送</div>
            </div>
            <div class="rounded-lg bg-primary/10 p-2 text-center">
              <div class="text-lg font-bold tabular-nums text-primary">{{ result.sent }}</div>
              <div class="text-[10px] text-muted-foreground">已发送</div>
            </div>
            <div
              class="rounded-lg p-2 text-center"
              :class="result.failed > 0 ? 'bg-destructive/10' : 'bg-muted/60'"
            >
              <div
                class="text-lg font-bold tabular-nums"
                :class="result.failed > 0 ? 'text-destructive' : ''"
              >
                {{ result.failed }}
              </div>
              <div class="text-[10px] text-muted-foreground">失败</div>
            </div>
          </div>
        </template>

        <!-- 飞出的纸飞机 -->
        <span
          ref="planeEl"
          class="pointer-events-none absolute left-1/2 top-1/2 z-10 -ml-[15px] -mt-[15px] size-[30px] opacity-0"
          aria-hidden="true"
        >
          <svg viewBox="0 0 30 30" class="size-full overflow-visible">
            <path class="fill-primary-foreground" d="M3 14.2 27 4l-7.6 21.6-5.4-6.2z" />
            <path class="fill-primary/60" d="M14 19.4 27 4 11.2 17.6l1.6 6.4z" />
          </svg>
        </span>
      </div>

      <DialogFooter>
        <Button
          v-if="phase === 'idle'"
          ref="actionBtn"
          class="w-full"
          :disabled="sending"
          @click="handleSend"
        >
          {{ sendLabel }}
        </Button>
        <template v-else>
          <Button variant="outline" :disabled="!ready || sending" @click="handleSend">
            <span class="relative inline-flex size-[22px] shrink-0 items-center justify-center">
              <svg viewBox="0 0 26 26" class="absolute size-[22px] -rotate-90" aria-hidden="true">
                <circle
                  class="stroke-muted"
                  cx="13"
                  cy="13"
                  r="10"
                  fill="none"
                  stroke-width="2.4"
                />
                <circle
                  class="stroke-primary stroke-linecap-round transition-[stroke-dashoffset] duration-1000 ease-linear"
                  cx="13"
                  cy="13"
                  r="10"
                  fill="none"
                  stroke-width="2.4"
                  :stroke-dasharray="RING_CIRCUMFERENCE"
                  :stroke-dashoffset="ringOffset"
                />
              </svg>
              <span v-if="!ready" class="text-[9px] font-bold tabular-nums">{{ secondsLeft }}</span>
              <span v-else class="text-[10px] font-bold text-primary">↻</span>
            </span>
            {{ waitText }}
          </Button>
          <Button @click="handleOpenChange(false)">{{ doneLabel }}</Button>
        </template>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
