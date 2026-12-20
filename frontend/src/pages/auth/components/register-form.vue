<script setup lang="ts">
import CaptchaVerify from '@/components/human-verify.vue'
import MailSendCard from '@/components/mail-send-card.vue'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { Spinner } from '@/components/ui/spinner'
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/ui/stepper'
import { useAuth } from '@/composables/use-auth'
import { resolveRegisterErrorKey, useEmailCode } from '@/composables/use-email-code'
import { useFieldErrors } from '@/composables/use-field-errors'
import {
  REGISTER_STEP_COUNT,
  registerSteps,
  useRegisterSteps,
} from '@/composables/use-register-steps'
import { ApiError } from '@/lib/api-response'
import { useCaptchaSettingsStore } from '@/stores/captcha-settings'
import type { HvError } from '@/types/hv'
import {
  registerFieldSchemas,
  registerSchema,
  sendEmailCodeSchema,
  type RegisterFormValues,
} from '@/validators/auth.schema'
import { lazyValidate } from '@/validators/lazy-validate'
import type { RegisterInput } from '@graduation/shared'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  LockIcon,
  MailIcon,
  UserIcon,
} from '@lucide/vue'
import { useForm } from '@tanstack/vue-form'
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { REGEXP_ONLY_DIGITS } from 'vue-input-otp'
import { useRouter } from 'vue-router'

const router = useRouter()
const { register } = useAuth()
const { t } = useI18n()
const translateErrors = useFieldErrors()
const captchaSettings = useCaptchaSettingsStore()

const loading = shallowRef(false)
const preparing = ref(false)
const showPassword = shallowRef(false)
const showConfirmPassword = shallowRef(false)
const submitErrorKey = shallowRef<string | null>(null)
const submitErrorText = shallowRef('')

const { sending: sendingCode, errorKey: codeErrorKey, send: sendCode } = useEmailCode()

const captchaRef = ref<InstanceType<typeof CaptchaVerify> | null>(null)
type PendingCaptchaAction =
  | { type: 'sendCode'; email: string }
  | { type: 'register'; payload: Omit<RegisterInput, 'hvTicket'> }
let pendingCaptcha: PendingCaptchaAction | null = null

const submitError = computed(() => {
  if (submitErrorKey.value) return t(submitErrorKey.value)

  return submitErrorText.value
})

const codeError = computed(() => (codeErrorKey.value ? t(codeErrorKey.value) : ''))

function resolveErrorMessage(error: unknown, fallbackKey: string): { key: string; text: string } {
  if (error instanceof ApiError) {
    if (error.issues.length > 0) {
      return { key: '', text: error.issues.map((issue) => issue.message).join('；') }
    }

    const mappedKey = resolveRegisterErrorKey(error)

    if (mappedKey) return { key: mappedKey, text: '' }
  }

  return { key: fallbackKey, text: error instanceof Error ? error.message : '' }
}

const form = useForm({
  defaultValues: {
    realName: '',
    email: '',
    emailCode: '',
    password: '',
    confirmPassword: '',
    studentNo: '',
    bindingCode: '',
  } satisfies RegisterFormValues,
  // 整表只在提交时校验一次，避免单个输入框失焦就点亮所有报错
  validators: {
    onSubmit: registerSchema,
  },
  listeners: {
    onChange: () => {
      submitErrorKey.value = null
      submitErrorText.value = ''
    },
  },
  onSubmit: async ({ value }) => {
    if (loading.value || pendingCaptcha || preparing.value) return

    submitErrorKey.value = null
    submitErrorText.value = ''

    // 空串表示未绑定花名册，转成 undefined 以符合后端「两者要么都填、要么都不填」的契约
    const hasBinding = Boolean(value.studentNo && value.bindingCode)
    const payload: Omit<RegisterInput, 'hvTicket'> = {
      realName: value.realName,
      email: value.email,
      emailCode: value.emailCode,
      password: value.password,
      confirmPassword: value.confirmPassword,
      studentNo: hasBinding ? value.studentNo : undefined,
      bindingCode: hasBinding ? value.bindingCode : undefined,
    }

    preparing.value = true

    try {
      if (await captchaSettings.isEnabled()) {
        pendingCaptcha = { type: 'register', payload }
        captchaRef.value?.show()
        return
      }

      await submitRegister(payload, '')
    } finally {
      preparing.value = false
    }
  },
})

async function submitRegister(
  payload: Omit<RegisterInput, 'hvTicket'>,
  ticket: string,
): Promise<void> {
  if (loading.value) return

  loading.value = true
  submitErrorKey.value = null
  submitErrorText.value = ''

  try {
    await register({ ...payload, hvTicket: ticket })
  } catch (error) {
    const resolved = resolveErrorMessage(error, 'registerForm.emailCode.registerFailed')

    submitErrorKey.value = resolved.key || null
    submitErrorText.value = resolved.text
    captchaRef.value?.reset()
  } finally {
    loading.value = false
  }
}

async function runSendCode(email: string, ticket: string, captchaRequired: boolean): Promise<void> {
  const ok = await sendCode(email, ticket, { captchaEnabled: captchaRequired })

  if (!ok) {
    mailCard.value?.markFailed()
    submitErrorKey.value = codeErrorKey.value
    if (captchaRequired) captchaRef.value?.reset()
  }
}

async function handleVerified(ticket: string): Promise<void> {
  const action = pendingCaptcha
  pendingCaptcha = null

  if (!action) return

  if (action.type === 'sendCode') {
    await runSendCode(action.email, ticket, true)
    return
  }

  await submitRegister(action.payload, ticket)
}

function handleCaptchaError(error: HvError): void {
  const action = pendingCaptcha
  pendingCaptcha = null

  if (action?.type === 'sendCode') mailCard.value?.markFailed()

  submitErrorKey.value = null
  submitErrorText.value = t('captcha.error', { message: error.message })
}

function handleCaptchaClose(): void {
  const action = pendingCaptcha
  pendingCaptcha = null

  if (action?.type === 'sendCode') mailCard.value?.markFailed()
}

/** 字段级惰性校验：只在用户改动过、失焦后才提示 */
const fieldValidators = {
  realName: lazyValidate(registerFieldSchemas.realName),
  email: lazyValidate(registerFieldSchemas.email),
  emailCode: lazyValidate(registerFieldSchemas.emailCode),
  password: lazyValidate(registerFieldSchemas.password),
  confirmPassword: lazyValidate(registerFieldSchemas.confirmPassword, (value) =>
    value === form.state.values.password ? [] : [{ message: 'validation.passwordMismatch' }],
  ),
  studentNo: lazyValidate(registerFieldSchemas.studentNo, (value) =>
    form.state.values.bindingCode && !value
      ? [{ message: 'validation.bindingCodeRequiredWithStudentNo' }]
      : [],
  ),
  bindingCode: lazyValidate(registerFieldSchemas.bindingCode, (value) =>
    form.state.values.studentNo && !value
      ? [{ message: 'validation.bindingCodeRequiredWithStudentNo' }]
      : [],
  ),
}

const currentEmail = form.useStore((state) => state.values.email)
const mailCard = shallowRef<InstanceType<typeof MailSendCard> | null>(null)

function updateEmail(value: string): void {
  form.setFieldValue('email', value)
}

function handleSendCode(value: string): void {
  updateEmail(value)
  submitErrorKey.value = null
  submitErrorText.value = ''

  const parsed = sendEmailCodeSchema.safeParse({ email: value })

  if (!parsed.success) {
    mailCard.value?.markInvalid()
    submitErrorKey.value = 'registerForm.emailCode.invalidEmail'
    return
  }

  if (pendingCaptcha || preparing.value) return

  void (async () => {
    preparing.value = true

    try {
      if (await captchaSettings.isEnabled()) {
        pendingCaptcha = { type: 'sendCode', email: parsed.data.email }
        captchaRef.value?.show()
        return
      }

      await runSendCode(parsed.data.email, '', false)
    } finally {
      preparing.value = false
    }
  })()
}

onMounted(() => {
  void captchaSettings.load()
})

const values = form.useStore((state) => state.values)
const { step, isFirst, isLast, descriptionKey, firstInvalidField, next, previous, goTo } =
  useRegisterSteps(values)

const stepDirection = shallowRef<'forward' | 'backward'>('forward')
const transitionName = computed(() =>
  stepDirection.value === 'forward' ? 'step-next' : 'step-prev',
)

function handleNext(): void {
  stepDirection.value = 'forward'

  const invalidField = firstInvalidField()

  if (invalidField) {
    // 邮箱已填但验证码未获取/未填写时给出精确提示
    submitErrorKey.value =
      invalidField === 'emailCode' && currentEmail.value
        ? 'registerForm.emailCode.required'
        : 'validation.required'
    submitErrorText.value = ''
    return
  }

  next()
}

function handlePrevious(): void {
  stepDirection.value = 'backward'
  previous()
}

function handleStepSelect(index: number): void {
  stepDirection.value = index < step.value ? 'backward' : 'forward'
  goTo(index)
}

const stepItems = computed(() => registerSteps.map((item, index) => ({ ...item, index })))
</script>

<template>
  <div
    class="w-full max-w-[420px] rounded-[28px] glass-card p-5 sm:p-6 relative overflow-hidden transition-colors duration-300"
  >
    <!-- 右上角拟态玻璃发光装饰：颜色取自 --primary -->
    <div class="absolute -top-10 -right-10 size-40 pointer-events-none select-none opacity-70">
      <svg viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg" class="size-full">
        <defs>
          <linearGradient
            id="registerRingGrad"
            x1="20"
            y1="20"
            x2="180"
            y2="180"
            gradientUnits="userSpaceOnUse"
          >
            <stop style="stop-color: var(--primary)" stop-opacity="0.75" />
            <stop offset="0.5" style="stop-color: var(--primary)" stop-opacity="0.4" />
            <stop offset="1" style="stop-color: var(--primary)" stop-opacity="0.1" />
          </linearGradient>
        </defs>
        <circle
          cx="120"
          cy="80"
          r="60"
          stroke="url(#registerRingGrad)"
          stroke-width="24"
          stroke-linecap="round"
          stroke-dasharray="140 60"
        />
        <circle
          cx="120"
          cy="80"
          r="60"
          class="text-primary"
          stroke="currentColor"
          stroke-width="4"
          stroke-linecap="round"
          stroke-dasharray="40 180"
          opacity="0.35"
        />
      </svg>
    </div>

    <div class="mb-1">
      <div
        class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold tracking-wider text-primary bg-primary/10 border border-primary/20"
      >
        <span>{{ $t('registerForm.badge') }}</span>
        <span class="w-2.5 h-[2px] bg-primary rounded-full" />
      </div>
    </div>

    <div class="mb-3">
      <h2 class="text-xl sm:text-2xl font-extrabold tracking-tight text-card-foreground">
        {{ $t('registerForm.title') }}
      </h2>
      <p class="text-xs text-muted-foreground mt-0.5">
        {{ $t('registerForm.description') }}
      </p>
    </div>

    <!-- 标准 Stepper：三列等宽、圆圈各自居中；连接线绝对定位不占布局宽度 -->
    <Stepper :model-value="step + 1" class="mb-3">
      <StepperItem
        v-for="item in stepItems"
        :key="item.titleKey"
        :step="item.index + 1"
        class="relative flex-1 flex-col items-center gap-1"
      >
        <StepperSeparator
          v-if="item.index < REGISTER_STEP_COUNT - 1"
          class="absolute top-[18px] left-[calc(50%_+_1rem)] right-[calc(-50%_+_1rem)] h-px"
        />
        <StepperTrigger :disabled="item.index > step" @click="handleStepSelect(item.index)">
          <StepperIndicator class="size-7">
            <CheckIcon v-if="item.index < step" class="size-3.5" />
            <span v-else class="text-[11px] font-semibold">{{ item.index + 1 }}</span>
          </StepperIndicator>
          <StepperTitle class="text-[10px] whitespace-nowrap">
            {{ $t(item.titleKey) }}
          </StepperTitle>
        </StepperTrigger>
      </StepperItem>
    </Stepper>

    <p class="mb-2 text-[11px] text-muted-foreground">
      {{ $t(descriptionKey) }}
    </p>

    <form class="flex flex-col gap-2.5" novalidate @submit.prevent="form.handleSubmit">
      <Transition
        mode="out-in"
        :enter-active-class="
          transitionName === 'step-next' ? 'animate-step-next' : 'animate-step-prev'
        "
        leave-active-class="opacity-0 transition-opacity duration-100 motion-reduce:transition-none"
      >
        <FieldGroup :key="step" class="gap-3">
          <!-- 第一步：邮箱验证（全站通用邮件动效组件） -->
          <template v-if="step === 0">
            <MailSendCard
              ref="mailCard"
              compact
              :model-value="currentEmail ?? ''"
              :sending="sendingCode"
              :cooldown="60"
              :submit-label="t('registerForm.emailCode.send')"
              :success-title="t('registerForm.emailCode.sent')"
              :resend-label="t('registerForm.emailCode.send')"
              :wait-label="t('registerForm.emailCode.resend', { seconds: '__SECONDS__' })"
              :change-label="t('registerForm.changeEmail')"
              @update:model-value="updateEmail"
              @send="handleSendCode"
              @resend="handleSendCode"
            >
              <!-- 保留原注册页输入框样式：透明 InputGroup + 图标 -->
              <template #input="{ email, invalid, inputId, onInput }">
                <Field :data-invalid="invalid">
                  <FieldLabel :for="inputId" class="sr-only">
                    {{ $t('registerForm.emailLabel') }}
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <MailIcon />
                    </InputGroupAddon>
                    <InputGroupInput
                      :id="inputId"
                      :model-value="email"
                      type="email"
                      autocomplete="email"
                      :placeholder="$t('registerForm.emailPlaceholder')"
                      :aria-invalid="invalid"
                      @update:model-value="(value: string | number) => onInput(String(value))"
                    />
                  </InputGroup>
                  <FieldError
                    :errors="translateErrors(form.getFieldMeta('email')?.errors ?? [])"
                    class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                  />
                </Field>
              </template>

              <template #success>
                <form.Field name="emailCode" :validators="fieldValidators.emailCode">
                  <template #default="{ field, state }">
                    <Field :data-invalid="state.meta.errors.length > 0 || Boolean(codeError)">
                      <FieldLabel :for="field.name" class="sr-only">
                        {{ t('registerForm.emailCode.label') }}
                      </FieldLabel>
                      <InputOTP
                        :id="field.name"
                        :model-value="field.state.value"
                        :maxlength="6"
                        :pattern="REGEXP_ONLY_DIGITS"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        :aria-invalid="state.meta.errors.length > 0"
                        class="w-full"
                        @update:model-value="
                          (value: string | undefined) => field.handleChange(value ?? '')
                        "
                        @blur="field.handleBlur"
                      >
                        <InputOTPGroup class="w-full">
                          <InputOTPSlot
                            v-for="index in 6"
                            :key="index"
                            :index="index - 1"
                            class="h-9 min-w-0 flex-1 px-0 text-xs"
                          />
                        </InputOTPGroup>
                      </InputOTP>
                      <FieldError
                        :errors="translateErrors(state.meta.errors)"
                        class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                      />
                      <div
                        v-if="codeError"
                        class="animate-auth-feedback px-2.5 py-1.5 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-[11px] motion-reduce:animate-none"
                      >
                        {{ codeError }}
                      </div>
                    </Field>
                  </template>
                </form.Field>
              </template>
            </MailSendCard>
          </template>

          <!-- 第二步：账号安全 -->
          <template v-else-if="step === 1">
            <form.Field name="password" :validators="fieldValidators.password">
              <template #default="{ field, state }">
                <Field :data-invalid="state.meta.errors.length > 0">
                  <FieldLabel :for="field.name" class="sr-only">
                    {{ $t('registerForm.passwordLabel') }}
                  </FieldLabel>
                  <div class="relative group">
                    <div
                      class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-muted-foreground group-focus-within:text-primary transition-colors"
                    >
                      <LockIcon class="w-4 h-4" />
                    </div>
                    <Input
                      :id="field.name"
                      :model-value="field.state.value"
                      :type="showPassword ? 'text' : 'password'"
                      autocomplete="new-password"
                      :placeholder="$t('registerForm.passwordPlaceholder')"
                      class="w-full h-10 pl-9 pr-9 rounded-lg bg-muted/60 border border-input aria-invalid:border-destructive/60 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground focus:bg-background transition-all duration-200"
                      :aria-invalid="state.meta.errors.length > 0"
                      @update:model-value="
                        (value: string | number) => field.handleChange(String(value))
                      "
                      @blur="field.handleBlur"
                    />
                    <button
                      type="button"
                      tabindex="-1"
                      class="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground transition-colors focus:outline-none cursor-pointer"
                      :aria-label="
                        showPassword
                          ? $t('registerForm.hidePassword')
                          : $t('registerForm.showPassword')
                      "
                      @click="showPassword = !showPassword"
                    >
                      <EyeOffIcon v-if="showPassword" class="w-4 h-4" />
                      <EyeIcon v-else class="w-4 h-4" />
                    </button>
                  </div>
                  <FieldError
                    :errors="translateErrors(state.meta.errors)"
                    class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                  />
                </Field>
              </template>
            </form.Field>

            <form.Field name="confirmPassword" :validators="fieldValidators.confirmPassword">
              <template #default="{ field, state }">
                <Field :data-invalid="state.meta.errors.length > 0">
                  <FieldLabel :for="field.name" class="sr-only">
                    {{ $t('registerForm.confirmPasswordLabel') }}
                  </FieldLabel>
                  <div class="relative group">
                    <div
                      class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-muted-foreground group-focus-within:text-primary transition-colors"
                    >
                      <LockIcon class="w-4 h-4" />
                    </div>
                    <Input
                      :id="field.name"
                      :model-value="field.state.value"
                      :type="showConfirmPassword ? 'text' : 'password'"
                      autocomplete="new-password"
                      :placeholder="$t('registerForm.confirmPasswordPlaceholder')"
                      class="w-full h-10 pl-9 pr-9 rounded-lg bg-muted/60 border border-input aria-invalid:border-destructive/60 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground focus:bg-background transition-all duration-200"
                      :aria-invalid="state.meta.errors.length > 0"
                      @update:model-value="
                        (value: string | number) => field.handleChange(String(value))
                      "
                      @blur="field.handleBlur"
                    />
                    <button
                      type="button"
                      tabindex="-1"
                      class="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground transition-colors focus:outline-none cursor-pointer"
                      :aria-label="
                        showConfirmPassword
                          ? $t('registerForm.hidePassword')
                          : $t('registerForm.showPassword')
                      "
                      @click="showConfirmPassword = !showConfirmPassword"
                    >
                      <EyeOffIcon v-if="showConfirmPassword" class="w-4 h-4" />
                      <EyeIcon v-else class="w-4 h-4" />
                    </button>
                  </div>
                  <FieldError
                    :errors="translateErrors(state.meta.errors)"
                    class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                  />
                </Field>
              </template>
            </form.Field>
          </template>

          <!-- 第三步：姓名与学籍（学籍选填） -->
          <template v-else>
            <form.Field name="realName" :validators="fieldValidators.realName">
              <template #default="{ field, state }">
                <Field :data-invalid="state.meta.errors.length > 0">
                  <FieldLabel :for="field.name" class="sr-only">
                    {{ $t('registerForm.realNameLabel') }}
                  </FieldLabel>
                  <div class="relative group">
                    <div
                      class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-muted-foreground group-focus-within:text-primary transition-colors"
                    >
                      <UserIcon class="w-4 h-4" />
                    </div>
                    <Input
                      :id="field.name"
                      :model-value="field.state.value"
                      type="text"
                      autocomplete="name"
                      :placeholder="$t('registerForm.realNamePlaceholder')"
                      class="w-full h-10 pl-9 pr-3 rounded-lg bg-muted/60 border border-input aria-invalid:border-destructive/60 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground focus:bg-background transition-all duration-200"
                      :aria-invalid="state.meta.errors.length > 0"
                      @update:model-value="
                        (value: string | number) => field.handleChange(String(value))
                      "
                      @blur="field.handleBlur"
                    />
                  </div>
                  <FieldError
                    :errors="translateErrors(state.meta.errors)"
                    class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                  />
                </Field>
              </template>
            </form.Field>

            <div class="grid grid-cols-2 gap-2">
              <form.Field name="studentNo" :validators="fieldValidators.studentNo">
                <template #default="{ field, state }">
                  <Field :data-invalid="state.meta.errors.length > 0">
                    <FieldLabel :for="field.name" class="sr-only">
                      {{ $t('registerForm.studentNoLabel') }}
                    </FieldLabel>
                    <Input
                      :id="field.name"
                      :model-value="field.state.value"
                      type="text"
                      autocomplete="off"
                      :placeholder="$t('registerForm.studentNoPlaceholder')"
                      class="w-full h-9 px-2.5 rounded-lg bg-muted/60 border border-input aria-invalid:border-destructive/60 text-xs text-foreground placeholder:text-muted-foreground focus:bg-background transition-all duration-200"
                      :aria-invalid="state.meta.errors.length > 0"
                      @update:model-value="
                        (value: string | number) => field.handleChange(String(value))
                      "
                      @blur="field.handleBlur"
                    />
                    <FieldError
                      :errors="translateErrors(state.meta.errors)"
                      class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                    />
                  </Field>
                </template>
              </form.Field>

              <form.Field name="bindingCode" :validators="fieldValidators.bindingCode">
                <template #default="{ field, state }">
                  <Field :data-invalid="state.meta.errors.length > 0">
                    <FieldLabel :for="field.name" class="sr-only">
                      {{ $t('registerForm.bindingCodeLabel') }}
                    </FieldLabel>
                    <Input
                      :id="field.name"
                      :model-value="field.state.value"
                      type="text"
                      autocomplete="off"
                      :placeholder="$t('registerForm.bindingCodePlaceholder')"
                      class="w-full h-9 px-2.5 rounded-lg bg-muted/60 border border-input aria-invalid:border-destructive/60 text-xs text-foreground placeholder:text-muted-foreground focus:bg-background transition-all duration-200"
                      :aria-invalid="state.meta.errors.length > 0"
                      @update:model-value="
                        (value: string | number) => field.handleChange(String(value))
                      "
                      @blur="field.handleBlur"
                    />
                    <FieldError
                      :errors="translateErrors(state.meta.errors)"
                      class="animate-auth-feedback text-[11px] leading-tight motion-reduce:animate-none"
                    />
                  </Field>
                </template>
              </form.Field>
            </div>

            <div
              class="px-2.5 py-1.5 rounded-lg bg-muted/70 border border-border flex items-center gap-1.5 text-[11px] text-muted-foreground"
            >
              <InfoIcon class="w-3.5 h-3.5 shrink-0 text-primary" />
              {{ $t('registerForm.bindingHint') }}
            </div>
          </template>
        </FieldGroup>
      </Transition>

      <div
        v-if="submitError"
        class="animate-auth-feedback p-2.5 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs motion-reduce:animate-none"
      >
        {{ submitError }}
      </div>

      <div class="flex gap-2">
        <Button
          v-if="!isFirst"
          type="button"
          variant="outline"
          class="h-10 sm:h-11 rounded-xl text-sm font-semibold"
          :disabled="loading"
          @click="handlePrevious"
        >
          <ArrowLeftIcon />
          {{ $t('registerForm.previous') }}
        </Button>
        <Button
          v-if="!isLast"
          type="button"
          class="flex-1 h-10 sm:h-11 rounded-xl text-sm font-semibold text-primary-foreground bg-primary shadow-md shadow-primary/25 hover:bg-primary/90 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-primary/30 active:translate-y-0 active:scale-[0.99] transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70 disabled:hover:translate-y-0"
          @click="handleNext"
        >
          {{ $t('registerForm.next') }}
          <ArrowRightIcon />
        </Button>
        <Button
          v-else
          type="submit"
          class="flex-1 h-10 sm:h-11 rounded-xl text-sm font-semibold text-primary-foreground bg-primary shadow-md shadow-primary/25 hover:bg-primary/90 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-primary/30 active:translate-y-0 active:scale-[0.99] transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70 disabled:hover:translate-y-0"
          :disabled="loading"
        >
          <Spinner v-if="loading" class="w-4 h-4 text-primary-foreground" />
          <span v-else class="flex items-center gap-1.5">
            {{ $t('registerForm.submit') }}
            <ArrowRightIcon />
          </span>
        </Button>
      </div>

      <div class="mt-1 pt-2 border-t border-border text-center text-xs text-muted-foreground">
        <span>{{ $t('registerForm.haveAccount') }}</span>
        <button
          type="button"
          class="font-semibold text-primary hover:text-primary/80 hover:underline cursor-pointer transition-colors"
          @click="router.push('/auth/sign-in')"
        >
          {{ $t('registerForm.signIn') }}
        </button>
      </div>
    </form>

    <CaptchaVerify
      ref="captchaRef"
      :trigger="false"
      @success="handleVerified"
      @error="handleCaptchaError"
      @close="handleCaptchaClose"
    />
  </div>
</template>
