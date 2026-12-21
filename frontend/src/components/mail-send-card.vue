<script setup lang="ts">
/**
 * 全站通用邮件发送卡片。
 *
 * 参考 Lucian UX/UI Prompt #405（MIT）的交互，移植为 Vue 3 组件：
 * 输入邮箱 → 点发送时纸飞机飞出 → 切换「检查邮箱」态（信封开合）→ 环形倒计时重发。
 *
 * 组件只负责交互与视觉，不发请求：父级通过 `send` 事件提供发送逻辑，
 * 失败时调用 `markFailed()` 回滚；`success` 插槽可插入验证码输入框，
 * 让注册/换绑等「发码后输入验证码」的场景也复用全部动效。
 */
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId } from 'vue'

/**
 * 输入态插槽参数：父级可完全自定义邮箱输入框样式，
 * 组件仍负责发送、动效、状态切换与校验时机。
 */
export interface MailSendInputSlotProps {
  email: string
  invalid: boolean
  shaking: boolean
  inputId: string
  onInput: (value: string) => void
}

const props = withDefaults(
  defineProps<{
    /** 初始邮箱 */
    modelValue?: string
    /** 发送按钮文案 */
    submitLabel?: string
    /** 已发送标题 */
    successTitle?: string
    /** 重发文案 */
    resendLabel?: string
    /** 倒计时文案，__SECONDS__ 占位（避开 vue-i18n 的 {xx} 插值） */
    waitLabel?: string
    /** 修改邮箱按钮文案 */
    changeLabel?: string
    /** 冷却秒数 */
    cooldown?: number
    /** 是否正在发送（父级请求进行中） */
    sending?: boolean
    /** 等待父级确认邮件请求成功后再切换成功态 */
    awaitConfirmation?: boolean
    /** 加载按钮文案 */
    sendingLabel?: string
    /** 紧凑模式：嵌入表单，高度自适应、无定宽 */
    compact?: boolean
    /** 成功态是否展示信封动画 */
    showEnvelope?: boolean
    /** 成功态是否展示重发按钮 */
    showResend?: boolean
    /** 邮箱只读：适用于邮箱已由页面其他控件确定的场景 */
    emailReadonly?: boolean
    /** 邮箱只读时是否隐藏浮动标签 */
    hideLabel?: boolean
  }>(),
  {
    modelValue: '',
    submitLabel: '发送',
    successTitle: '请查收邮件',
    resendLabel: '重新发送',
    waitLabel: '__SECONDS__ 秒后重发',
    changeLabel: '修改',
    cooldown: 20,
    sending: false,
    awaitConfirmation: false,
    sendingLabel: '发送中…',
    compact: false,
    showEnvelope: true,
    showResend: true,
    emailReadonly: false,
    hideLabel: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  send: [email: string]
  resend: [email: string]
  change: []
  sent: []
}>()

const uid = useId()
const email = ref(props.modelValue)
const sent = shallowRef(false)
const invalid = shallowRef(false)
const shaking = shallowRef(false)
const secondsLeft = shallowRef(0)
const ready = shallowRef(false)

const rootEl = ref<HTMLElement | null>(null)
const planeEl = ref<HTMLElement | null>(null)

let cooldownTimer: ReturnType<typeof setInterval> | null = null
let stateTimer: ReturnType<typeof setTimeout> | null = null
let shakeTimer: ReturnType<typeof setTimeout> | null = null
let pendingSubmitter: HTMLElement | null = null

const prefersReduced = computed(
  () =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
)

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

function clearTimers(): void {
  if (cooldownTimer) {
    clearInterval(cooldownTimer)
    cooldownTimer = null
  }
  if (stateTimer) {
    clearTimeout(stateTimer)
    stateTimer = null
  }
  if (shakeTimer) {
    clearTimeout(shakeTimer)
    shakeTimer = null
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

/** 纸飞机从按钮飞向右上角；reduced-motion 时跳过 */
function flyPlane(source: HTMLElement | null): void {
  if (prefersReduced.value || !source || !planeEl.value || !rootEl.value) return

  const box = rootEl.value.getBoundingClientRect()
  const from = source.getBoundingClientRect()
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

function handleSend(event?: Event): void {
  if (props.sending) return

  const value = email.value.trim()
  const submitter = (event as SubmitEvent | undefined)?.submitter
  pendingSubmitter = submitter instanceof HTMLElement ? submitter : null

  if (props.awaitConfirmation) {
    emit('send', value)
    return
  }

  flyPlane(pendingSubmitter)
  pendingSubmitter = null

  stateTimer = setTimeout(
    () => {
      sent.value = true
      startCooldown()
      emit('sent')
    },
    prefersReduced.value ? 0 : 420,
  )

  // 通知父级真正发信；失败时父级可调用 markFailed() 回滚
  emit('send', value)
}

/** 邮箱格式错误或发信失败时调用：抖动提示并回到输入态 */
function markInvalid(): void {
  clearTimers()
  sent.value = false
  ready.value = false
  invalid.value = true
  shaking.value = false
  void nextTick(() => {
    shaking.value = true
    shakeTimer = setTimeout(() => (shaking.value = false), 450)
  })
}

/** 发信请求失败时由父级调用：撤销成功态并标红 */
function markFailed(): void {
  pendingSubmitter = null
  markInvalid()
}

/** 父级确认邮件请求成功后调用，成功动画与倒计时从此时开始 */
function markSent(): void {
  clearTimers()
  flyPlane(pendingSubmitter)
  pendingSubmitter = null
  sent.value = true
  invalid.value = false
  startCooldown()
  emit('sent')
}

function handleResend(event: Event): void {
  if (!ready.value || props.sending) return
  const source = event.target instanceof HTMLElement ? event.target.closest('button') : null
  pendingSubmitter = source
  emit('resend', email.value.trim())
  if (!props.awaitConfirmation) {
    flyPlane(source)
    pendingSubmitter = null
    startCooldown()
  }
}

function handleChange(): void {
  clearTimers()
  sent.value = false
  ready.value = false
  secondsLeft.value = 0
  invalid.value = false
  emit('change')
}

function onInput(value: string | number): void {
  email.value = String(value)
  invalid.value = false
  emit('update:modelValue', email.value)
}

onBeforeUnmount(clearTimers)

defineExpose({ markInvalid, markFailed, markSent })
</script>

<template>
  <div
    ref="rootEl"
    :class="
      compact
        ? 'relative w-full'
        : 'relative mx-auto flex min-h-[300px] w-full max-w-[340px] items-center justify-center'
    "
  >
    <div :class="compact ? 'relative w-full' : 'relative h-[178px] w-full'">
      <Transition
        mode="out-in"
        enter-active-class="transition-all duration-300 motion-reduce:transition-none"
        leave-active-class="transition-all duration-150 motion-reduce:transition-none"
        enter-from-class="opacity-0 scale-95"
        leave-to-class="opacity-0 scale-95"
      >
        <!-- 输入态 -->
        <form
          v-if="!sent"
          key="input"
          class="flex flex-col justify-center gap-3"
          :class="shaking ? 'animate-mail-shake' : ''"
          novalidate
          @submit.prevent="handleSend"
        >
          <!-- 自定义输入态：父级保留原有输入框样式，组件只管动效与流程 -->
          <slot
            v-if="$slots.input"
            name="input"
            :email="email"
            :invalid="invalid"
            :input-id="uid"
            :on-input="onInput"
          />
          <div
            v-else
            class="relative h-[52px] rounded-xl bg-background shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--primary)] focus-within:ring-4 focus-within:ring-primary/12"
            :class="invalid ? 'shadow-[inset_0_0_0_1px_var(--destructive)]' : ''"
          >
            <label
              v-if="!hideLabel"
              :for="uid"
              class="pointer-events-none absolute left-[15px] top-[17px] origin-left text-sm text-muted-foreground transition-transform duration-300"
              :class="email ? '-translate-y-2.5 scale-75' : ''"
            >
              邮箱地址
            </label>
            <input
              :id="uid"
              :value="email"
              type="email"
              autocomplete="email"
              spellcheck="false"
              :readonly="emailReadonly || sending"
              :class="hideLabel ? 'px-[15px] py-0' : 'px-[15px] pb-1.5 pt-[21px]'"
              class="absolute inset-0 h-full w-full rounded-xl border-0 bg-transparent text-sm text-foreground outline-none"
              :aria-invalid="invalid"
              @input="onInput(($event.target as HTMLInputElement).value)"
            />
          </div>
          <Button
            type="submit"
            class="h-12 rounded-[14px] text-sm font-semibold transition-transform hover:-translate-y-px active:scale-[.97,.93]"
            :disabled="sending"
          >
            <template v-if="sending">
              <Spinner class="size-4" />
              {{ sendingLabel }}
            </template>
            <template v-else>{{ submitLabel }}</template>
          </Button>
        </form>

        <!-- 已发送态 -->
        <div v-else key="sent" class="flex flex-col items-center text-center">
          <svg
            v-if="showEnvelope"
            :class="compact ? 'h-[42px] w-[50px]' : 'h-[60px] w-[72px]'"
            class="overflow-visible"
            viewBox="0 0 72 60"
            aria-hidden="true"
          >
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
          <p
            :class="[
              showEnvelope ? (compact ? 'mt-1.5' : 'mt-3') : '',
              compact ? 'text-sm' : 'text-base',
            ]"
            class="font-semibold"
          >
            {{ sending ? sendingLabel : successTitle }}
          </p>
          <div class="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span class="max-w-[180px] truncate">{{ email }}</span>
            <button
              type="button"
              class="rounded px-1.5 py-0.5 text-xs font-semibold text-primary hover:bg-primary/10"
              @click="handleChange"
            >
              {{ changeLabel }}
            </button>
          </div>

          <!-- 验证码输入等自定义内容（注册/换绑场景） -->
          <div v-if="$slots.success" :class="compact ? 'mt-2' : 'mt-3'" class="w-full">
            <slot name="success" />
          </div>

          <Button
            v-if="showResend"
            type="button"
            variant="outline"
            :class="compact ? 'mt-2' : 'mt-3.5'"
            class="h-9 gap-2 rounded-full px-3.5 text-xs font-semibold"
            :disabled="!ready || sending"
            @click="handleResend($event)"
          >
            <Spinner v-if="sending" class="size-4" />
            <span v-if="sending">{{ sendingLabel }}</span>
            <template v-else>
              <span class="relative inline-flex size-[26px] shrink-0 items-center justify-center">
                <svg viewBox="0 0 26 26" class="absolute size-[26px] -rotate-90" aria-hidden="true">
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
                <span v-if="!ready" class="text-[10px] font-bold tabular-nums">{{
                  secondsLeft
                }}</span>
                <span v-else class="text-[10px] font-bold text-primary">↻</span>
              </span>
              {{ waitText }}
            </template>
          </Button>
        </div>
      </Transition>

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
    <p class="sr-only" role="status">{{ sending ? sendingLabel : sent ? successTitle : '' }}</p>
  </div>
</template>
