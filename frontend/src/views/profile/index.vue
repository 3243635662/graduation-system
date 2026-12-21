<script setup lang="ts">
/**
 * 个人中心 /profile
 *
 * 布局：顶部身份名片 → 下方左（个人资料）/ 右（账号安全）两列。
 * 账号安全内用 Tabs 区分「修改密码」与「换绑邮箱」，
 * 换绑邮箱按 验证密码 → 解绑原邮箱 → 验证新邮箱 → 完成绑定 四步推进。
 */
import { BasicPage } from '@/components/global-layout'
import CaptchaVerify from '@/components/human-verify.vue'
import MailSendCard from '@/components/mail-send-card.vue'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/ui/stepper'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import UserAvatar from '@/components/user-avatar.vue'
import UserIdentifier from '@/components/user-identifier.vue'
import { useEmailCode } from '@/composables/use-email-code'
import { useSubmitAction } from '@/composables/use-submit-action'
import { USER_STATUS_LABEL, USER_STATUS_TONE } from '@/constants/rbac-labels'
import { ApiError } from '@/lib/api-response'
import {
  bindEmail,
  cancelEmailChange,
  sendBindEmailCode,
  sendResetPasswordCode,
  unbindEmail,
  verifyEmailChangePassword,
} from '@/services/api/auth.api'
import { useAuthStore } from '@/stores/auth'
import { useCaptchaSettingsStore } from '@/stores/captcha-settings'
import type { HvError } from '@/types/hv'
import {
  bindEmailSchema,
  emailChangePasswordSchema,
  profileFieldSchemas,
  profileSchema,
  resetPasswordSchema,
  sendEmailCodeSchema,
} from '@/validators/auth.schema'
import { lazyFieldError } from '@/validators/lazy-field-error'
import { firstIssueMessage } from '@/validators/rbac.schema'
import type { UpdateMyProfileInput } from '@graduation/shared'
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CameraIcon,
  CheckCircle2Icon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  LockIcon,
  MailIcon,
  MailWarningIcon,
  PhoneIcon,
  RotateCcwIcon,
  SaveIcon,
  ShieldCheckIcon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
} from '@lucide/vue'
import { isCancel } from 'axios'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { REGEXP_ONLY_DIGITS } from 'vue-input-otp'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

type EmailStep = 1 | 2 | 3 | 4

const emailSteps = ref([
  { step: 1, title: '验证密码' },
  { step: 2, title: '解绑原邮箱' },
  { step: 3, title: '验证新邮箱' },
  { step: 4, title: '完成绑定' },
])

const authStore = useAuthStore()
const captchaSettings = useCaptchaSettingsStore()
const router = useRouter()
const { t, te } = useI18n()

const { submitting: savingProfile, submit: submitProfile } = useSubmitAction()
const { submitting: resettingPassword, submit: submitPassword } = useSubmitAction()
const { submitting: refreshingUser, submit: submitRefreshUser } = useSubmitAction()
const { submitting: verifyingPassword, submit: submitVerifyPassword } = useSubmitAction()
const { submitting: unbindingEmail, submit: submitUnbindEmail } = useSubmitAction()
const { submitting: bindingEmail, submit: submitBindEmail } = useSubmitAction()

const pwdCode = useEmailCode((email, hvTicket) => sendResetPasswordCode({ email, hvTicket }))
let bindSendError: unknown = null
const bindCode = useEmailCode(async (email: string, hvTicket: string) => {
  bindSendError = null

  try {
    return await sendBindEmailCode({
      email,
      changeToken: emailChangeToken.value,
      hvTicket,
    })
  } catch (error) {
    bindSendError = error
    if (isTokenError(error)) resetEmailChangeFlow()
    throw error
  }
})

/** 组合式函数返回的 ref 在模板中需顶层解包，这里统一给出模板别名 */
const pwdSending = pwdCode.sending
const bindSending = bindCode.sending
const pwdMailCard = shallowRef<InstanceType<typeof MailSendCard> | null>(null)
const bindMailCard = shallowRef<InstanceType<typeof MailSendCard> | null>(null)
const captchaRef = ref<InstanceType<typeof CaptchaVerify> | null>(null)
type PendingCaptchaAction = { type: 'pwd'; email: string } | { type: 'bind'; email: string }
let pendingCaptcha: PendingCaptchaAction | null = null
const preparingCaptcha = ref(false)
const activeMailAction = ref<'pwd' | 'bind' | null>(null)

// ── 个人资料表单 ────────────────────────────────────────
const realName = ref('')
const phone = ref('')
const profileTouched = ref({ realName: false, phone: false })
/** 只有真正改动过内容才算 dirty；仅聚焦/失焦不应触发校验 */
const profileDirty = ref({ realName: false, phone: false })
const profileSubmitted = ref(false)
let suppressUserSync = false

// ── 头像流式上传（仅支持照片文件，不接受外链 URL） ──────
const AVATAR_ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const AVATAR_MAX_BYTES = 2 * 1024 * 1024
const avatarFileInput = ref<HTMLInputElement | null>(null)
const uploadingAvatar = ref(false)
const avatarUploadProgress = ref(0)
const localAvatarPreview = ref('')
let avatarAbortController: AbortController | null = null

function clearLocalAvatarPreview(): void {
  if (localAvatarPreview.value) {
    URL.revokeObjectURL(localAvatarPreview.value)
    localAvatarPreview.value = ''
  }
}

function triggerAvatarPicker(): void {
  if (uploadingAvatar.value) return
  avatarFileInput.value?.click()
}

function cancelAvatarUpload(): void {
  if (!uploadingAvatar.value || !avatarAbortController) return
  avatarAbortController.abort()
}

async function handleAvatarFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''

  if (!file || uploadingAvatar.value) return

  if (!AVATAR_ACCEPTED_TYPES.has(file.type)) {
    toast.error('仅支持 JPEG、PNG 或 WebP 格式的图片')
    return
  }

  if (file.size > AVATAR_MAX_BYTES) {
    toast.error('头像文件大小不能超过 2MB')
    return
  }

  clearLocalAvatarPreview()
  localAvatarPreview.value = URL.createObjectURL(file)
  uploadingAvatar.value = true
  avatarUploadProgress.value = 0

  const controller = new AbortController()
  avatarAbortController = controller

  try {
    await authStore.uploadAvatar(file, {
      signal: controller.signal,
      onProgress: (percent) => {
        avatarUploadProgress.value = percent
      },
    })
    toast.success('头像上传成功')
  } catch (error) {
    if (isCancel(error)) {
      toast.info('已取消头像上传')
    } else {
      const msg = error instanceof Error ? error.message : '头像上传失败，请稍后重试'
      toast.error(msg)
    }
  } finally {
    uploadingAvatar.value = false
    avatarUploadProgress.value = 0
    avatarAbortController = null
    clearLocalAvatarPreview()
  }
}

type ProfileField = keyof typeof profileFieldSchemas

function resetProfileFormMeta(): void {
  profileTouched.value = { realName: false, phone: false }
  profileDirty.value = { realName: false, phone: false }
  profileSubmitted.value = false
}

function hydrateProfileForm(): void {
  const u = authStore.user
  if (!u) return

  realName.value = u.realName ?? ''
  phone.value = u.phone ?? ''
  resetProfileFormMeta()
}

function markTouched(field: ProfileField): void {
  profileTouched.value[field] = true
}

function markDirty(field: ProfileField): void {
  profileDirty.value[field] = true
}

// ── 修改密码表单 ────────────────────────────────────────
const pwdCodeValue = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const showNewPwd = ref(false)
const showConfirmPwd = ref(false)

// ── 换绑邮箱流程 ────────────────────────────────────────
const emailStep = ref<EmailStep>(1)
const emailChangeToken = ref('')
const hadBoundEmail = ref(false)
const currentPassword = ref('')
const showCurrentPassword = ref(false)
const newEmail = ref('')
const bindCodeValue = ref('')
const tokenExpiresAt = ref(0)
const nowTs = ref(Date.now())
let expiryTimer: ReturnType<typeof setTimeout> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null

const tokenSecondsLeft = computed(() =>
  tokenExpiresAt.value ? Math.max(0, Math.ceil((tokenExpiresAt.value - nowTs.value) / 1000)) : 0,
)

async function handleRefreshUser() {
  const preserveEdits = isDirty.value
  if (preserveEdits) toast.info('当前有未保存的修改，仅同步账号与角色信息，表单内容已保留')

  suppressUserSync = true

  try {
    await submitRefreshUser(() => authStore.fetchMe(), {
      success: '已同步最新档案与角色信息',
    })
  } finally {
    suppressUserSync = false
    if (!preserveEdits) hydrateProfileForm()
  }
}

function formatMsg(msg: string) {
  return te(msg) ? t(msg) : msg
}

function fieldError(field: ProfileField): string {
  const values = { realName: realName.value, phone: phone.value }

  return lazyFieldError(
    profileFieldSchemas[field],
    values[field],
    {
      dirty: profileDirty.value[field],
      touched: profileTouched.value[field],
      submitted: profileSubmitted.value,
    },
    formatMsg,
  )
}

const realNameError = computed(() => fieldError('realName'))
const phoneError = computed(() => fieldError('phone'))

if (authStore.user) hydrateProfileForm()

onMounted(async () => {
  void captchaSettings.load()
  try {
    await authStore.fetchMe()
  } catch {
    /* silent */
  }
  if (!isDirty.value) hydrateProfileForm()
})

watch(newEmail, () => {
  bindCodeValue.value = ''
  bindCode.reset()
})

onUnmounted(() => {
  clearChangeTimers()
  avatarAbortController?.abort()
  clearLocalAvatarPreview()
})

// ── 资料预览与脏检查 ────────────────────────────────────
const previewName = computed(
  () => realName.value.trim() || authStore.user?.realName || '未设置姓名',
)
const previewAvatar = computed(() => localAvatarPreview.value || authStore.user?.avatarUrl || '')
const avatarFallback = computed(() => {
  const n = previewName.value
  if (!n || n === '未设置姓名') return 'U'
  return /^[\u4e00-\u9fa5]+$/.test(n) ? n.slice(-2) : n.slice(0, 2).toUpperCase()
})
const isDirty = computed(
  () =>
    realName.value !== (authStore.user?.realName ?? '') ||
    phone.value !== (authStore.user?.phone ?? ''),
)

// 用户正在编辑时不覆盖表单；手动刷新/拉取资料时由对应流程显式同步
watch(
  () => authStore.user,
  () => {
    if (suppressUserSync || isDirty.value) return
    hydrateProfileForm()
  },
)

// ── 修改密码 ────────────────────────────────────────────
const pwdStrength = computed(() => {
  const p = newPassword.value
  if (!p) return 0
  let s = 0
  if (p.length >= 8) s++
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++
  if (/\d/.test(p)) s++
  if (/[^a-zA-Z0-9]/.test(p)) s++
  return s
})
const strengthMeta = computed(() => {
  return [
    { label: '—', bar: 'bg-muted', text: 'text-muted-foreground' },
    { label: '较弱', bar: 'bg-destructive', text: 'text-destructive' },
    { label: '一般', bar: 'bg-amber-500', text: 'text-amber-500' },
    { label: '良好', bar: 'bg-blue-500', text: 'text-blue-500' },
    { label: '强', bar: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' },
  ][pwdStrength.value]
})
const currentUser = computed(() => authStore.user)
const boundEmail = computed(() => currentUser.value?.email ?? '')
const hasBoundEmail = computed(() => Boolean(boundEmail.value))
const canSubmitPwd = computed(
  () =>
    !resettingPassword.value &&
    hasBoundEmail.value &&
    pwdCodeValue.value.length === 6 &&
    newPassword.value.length >= 8 &&
    newPassword.value === confirmPassword.value,
)

// ── 换绑邮箱计算状态 ────────────────────────────────────
const canVerifyPassword = computed(
  () =>
    !verifyingPassword.value && emailChangePasswordSchema.safeParse(currentPassword.value).success,
)
const canBindEmail = computed(
  () =>
    Boolean(emailChangeToken.value) &&
    !bindingEmail.value &&
    bindEmailSchema.safeParse({ email: newEmail.value, emailCode: bindCodeValue.value }).success,
)

function isTokenError(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 40014 || error.code === 40015)
}

function clearChangeTimers(): void {
  if (expiryTimer) clearTimeout(expiryTimer)
  if (tickTimer) clearInterval(tickTimer)
  expiryTimer = null
  tickTimer = null
  tokenExpiresAt.value = 0
}

async function resetEmailChangeFlow(message?: string): Promise<void> {
  const token = emailChangeToken.value

  clearChangeTimers()
  emailChangeToken.value = ''
  currentPassword.value = ''
  showCurrentPassword.value = false
  newEmail.value = ''
  bindCodeValue.value = ''
  bindCode.reset()
  emailStep.value = 1
  if (message) toast.info(message)

  // 令牌还在时通知服务端清理；已解绑的情况下服务端会一并恢复原邮箱
  if (token) {
    try {
      const user = await cancelEmailChange({ changeToken: token })
      authStore.setUser(user)
      toast.success(
        user.email ? '已取消换绑，原邮箱已恢复' : '换绑已取消，当前邮箱仍未绑定，请重新完成绑定',
      )
    } catch {
      // 令牌过期或已失效时无需额外处理，前端状态已经回到第一步
    }
  }
}

function startChangeTimers(seconds: number): void {
  clearChangeTimers()
  nowTs.value = Date.now()
  tokenExpiresAt.value = nowTs.value + seconds * 1000
  expiryTimer = setTimeout(
    () => resetEmailChangeFlow('验证已过期，请重新验证当前密码'),
    seconds * 1000,
  )
  tickTimer = setInterval(() => {
    nowTs.value = Date.now()
  }, 1000)
}

// ── 操作 ────────────────────────────────────────────────
function handleReset() {
  hydrateProfileForm()
  toast.info('已还原为保存的数据')
}

async function handleSaveProfile() {
  profileSubmitted.value = true

  const parsed = profileSchema.safeParse({
    realName: realName.value,
    phone: phone.value,
  })
  if (!parsed.success) {
    toast.error(formatMsg(firstIssueMessage(parsed.error)))
    return
  }
  const payload: UpdateMyProfileInput = {
    realName: parsed.data.realName,
    phone: parsed.data.phone || null,
  }
  await submitProfile(() => authStore.updateProfile(payload), { success: '个人资料已保存' })
  resetProfileFormMeta()
}

async function handleSendCode(): Promise<void> {
  const email = authStore.user?.email
  if (!email) {
    toast.info('当前未绑定邮箱，请先在「换绑邮箱」中完成绑定')
    return
  }
  if (pendingCaptcha || preparingCaptcha.value) return
  preparingCaptcha.value = true
  activeMailAction.value = 'pwd'

  try {
    if (await captchaSettings.isEnabled()) {
      pendingCaptcha = { type: 'pwd', email }
      captchaRef.value?.show()
      return
    }

    await runSendAction({ type: 'pwd', email }, '', false)
  } finally {
    preparingCaptcha.value = false
    if (!pendingCaptcha && !pwdCode.sending.value && activeMailAction.value === 'pwd') {
      activeMailAction.value = null
    }
  }
}

async function handleSavePwd() {
  const email = authStore.user?.email
  if (!email) {
    toast.info('当前未绑定邮箱，请先在「换绑邮箱」中完成绑定')
    return
  }
  const parsed = resetPasswordSchema.safeParse({
    email,
    emailCode: pwdCodeValue.value,
    password: newPassword.value,
    confirmPassword: confirmPassword.value,
  })
  if (!parsed.success) {
    toast.error(formatMsg(firstIssueMessage(parsed.error)))
    return
  }
  await submitPassword(async () => {
    await authStore.resetPassword({
      email,
      emailCode: parsed.data.emailCode,
      password: parsed.data.password,
      confirmPassword: parsed.data.confirmPassword,
    })
    toast.success('密码已更新，请重新登录')
    pwdCodeValue.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    pwdCode.reset()
    setTimeout(() => router.push('/auth/sign-in'), 1500)
  })
}

async function handleVerifyPassword() {
  const parsed = emailChangePasswordSchema.safeParse(currentPassword.value)
  if (!parsed.success) {
    toast.error(formatMsg(firstIssueMessage(parsed.error)))
    return
  }

  const ok = await submitVerifyPassword(
    async () => {
      const result = await verifyEmailChangePassword(parsed.data)
      emailChangeToken.value = result.changeToken
      hadBoundEmail.value = Boolean(authStore.user?.email)
      emailStep.value = hadBoundEmail.value ? 2 : 3
      startChangeTimers(result.expiresIn)
    },
    { success: '身份验证通过，请继续换绑邮箱' },
  )

  if (!ok) currentPassword.value = ''
}

async function handleUnbindEmail() {
  await submitUnbindEmail(
    async () => {
      await unbindEmail({ changeToken: emailChangeToken.value })
      const userBeforeUnbind = authStore.user
      if (userBeforeUnbind) authStore.setUser({ ...userBeforeUnbind, email: null })
      void authStore.fetchMe().catch(() => undefined)
      emailStep.value = 3
    },
    { success: '原邮箱已解绑，请填写新邮箱' },
  )
}

async function handleSendBindCode(): Promise<void> {
  const parsed = sendEmailCodeSchema.safeParse({ email: newEmail.value })
  if (!parsed.success) {
    toast.error(formatMsg(firstIssueMessage(parsed.error)))
    return
  }
  if (pendingCaptcha || preparingCaptcha.value) return
  preparingCaptcha.value = true
  activeMailAction.value = 'bind'

  try {
    if (await captchaSettings.isEnabled()) {
      pendingCaptcha = { type: 'bind', email: parsed.data.email }
      captchaRef.value?.show()
      return
    }

    await runSendAction({ type: 'bind', email: parsed.data.email }, '', false)
  } finally {
    preparingCaptcha.value = false
    if (!pendingCaptcha && !bindCode.sending.value && activeMailAction.value === 'bind') {
      activeMailAction.value = null
    }
  }
}

async function runSendAction(
  action: PendingCaptchaAction,
  ticket: string,
  captchaRequired: boolean,
): Promise<void> {
  if (action.type === 'pwd') {
    const ok = await pwdCode.send(action.email, ticket, { captchaEnabled: captchaRequired })

    if (ok) {
      pwdMailCard.value?.markSent()
      toast.success(`验证码已发送至 ${action.email}`)
    } else {
      pwdMailCard.value?.markFailed()
      if (pwdCode.errorKey.value) toast.error(formatMsg(pwdCode.errorKey.value))
      if (captchaRequired) captchaRef.value?.reset()
    }

    if (activeMailAction.value === 'pwd') activeMailAction.value = null
    return
  }

  const ok = await bindCode.send(action.email, ticket, { captchaEnabled: captchaRequired })

  if (ok) {
    bindMailCard.value?.markSent()
    toast.success(`验证码已发送至 ${action.email}`)
  } else {
    bindMailCard.value?.markFailed()
    if (bindSendError instanceof ApiError) toast.error(bindSendError.message)
    else if (bindCode.errorKey.value) toast.error(formatMsg(bindCode.errorKey.value))
    if (captchaRequired) captchaRef.value?.reset()
  }
  if (activeMailAction.value === 'bind') activeMailAction.value = null
}

async function handleVerified(ticket: string): Promise<void> {
  const action = pendingCaptcha
  pendingCaptcha = null

  if (!action) return

  await runSendAction(action, ticket, true)
}

function handleCaptchaError(error: HvError): void {
  const action = pendingCaptcha
  pendingCaptcha = null

  if (action?.type === 'pwd') pwdMailCard.value?.markFailed()
  if (action?.type === 'bind') bindMailCard.value?.markFailed()
  activeMailAction.value = null

  toast.error(t('captcha.error', { message: error.message }))
}

function handleCaptchaClose(): void {
  const action = pendingCaptcha
  pendingCaptcha = null

  if (action?.type === 'pwd') pwdMailCard.value?.markFailed()
  if (action?.type === 'bind') bindMailCard.value?.markFailed()
  activeMailAction.value = null
}

async function handleBindEmail() {
  const parsed = bindEmailSchema.safeParse({
    email: newEmail.value,
    emailCode: bindCodeValue.value,
  })
  if (!parsed.success) {
    toast.error(formatMsg(firstIssueMessage(parsed.error)))
    return
  }

  await submitBindEmail(
    async () => {
      try {
        const nextUser = await bindEmail({
          email: parsed.data.email,
          emailCode: parsed.data.emailCode,
          changeToken: emailChangeToken.value,
        })
        authStore.setUser(nextUser)
        clearChangeTimers()
        emailChangeToken.value = ''
        hadBoundEmail.value = false
        currentPassword.value = ''
        emailStep.value = 4
      } catch (error) {
        if (isTokenError(error)) resetEmailChangeFlow()
        throw error
      }
    },
    { success: '新邮箱绑定成功' },
  )
}
</script>

<template>
  <BasicPage title="个人中心" description="集中管理个人资料、登录密码与绑定邮箱。">
    <template #actions>
      <RefreshButton
        title="重新同步最新档案与角色信息"
        :loading="refreshingUser"
        @click="handleRefreshUser"
      />
    </template>
    <div class="flex w-full flex-col gap-6">
      <!-- 顶部身份名片 -->
      <Card class="border shadow-xs">
        <CardContent class="p-5">
          <div class="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div class="flex min-w-0 items-center gap-4">
              <div class="relative shrink-0">
                <input
                  ref="avatarFileInput"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="hidden"
                  @change="handleAvatarFileChange"
                />
                <button
                  type="button"
                  class="group relative block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  :class="uploadingAvatar ? 'cursor-wait' : 'cursor-pointer'"
                  :disabled="uploadingAvatar"
                  :title="
                    uploadingAvatar ? '头像上传中…' : '点击上传新头像（JPEG/PNG/WebP，最大 2MB）'
                  "
                  @click="triggerAvatarPicker"
                >
                  <UserAvatar
                    :src="previewAvatar"
                    :alt="previewName"
                    :fallback="avatarFallback"
                    class="size-14 shrink-0 rounded-full ring-1 ring-border"
                    fallback-class="bg-primary/10 text-sm font-semibold text-primary dark:bg-primary/20"
                  />
                  <span
                    class="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100"
                    :class="{ 'opacity-100': uploadingAvatar }"
                  >
                    <Spinner v-if="uploadingAvatar" class="size-4 text-white" />
                    <CameraIcon v-else class="size-4" />
                  </span>
                </button>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-base font-semibold text-foreground">{{
                    previewName
                  }}</span>
                  <span
                    v-if="isDirty"
                    class="shrink-0 rounded-full border border-amber-500/20 bg-amber-500/10 px-1.5 py-px text-[10px] font-medium leading-tight text-amber-600 dark:text-amber-400"
                    >未保存</span
                  >
                </div>
                <div class="mt-0.5 flex items-center gap-1.5 text-xs">
                  <MailIcon class="size-3.5 shrink-0 text-muted-foreground" />
                  <span
                    class="truncate font-mono"
                    :class="
                      hasBoundEmail ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400'
                    "
                    >{{ boundEmail || '未绑定邮箱' }}</span
                  >
                </div>
                <div class="mt-2 flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    v-if="currentUser"
                    :label="USER_STATUS_LABEL[currentUser.status]"
                    :tone="USER_STATUS_TONE[currentUser.status]"
                  />
                  <template v-if="currentUser?.roles?.length">
                    <span class="text-xs text-border">·</span>
                    <Badge
                      v-for="role in currentUser.roles"
                      :key="role.id"
                      variant="outline"
                      class="h-5 border-primary/25 bg-primary/5 px-1.5 text-[11px] font-normal text-primary dark:bg-primary/10"
                    >
                      {{
                        role.scopeOrgUnitName
                          ? `${role.name} · ${role.scopeOrgUnitName}`
                          : role.name
                      }}
                    </Badge>
                  </template>
                </div>
              </div>
            </div>

            <div class="flex shrink-0 items-center justify-end">
              <div
                class="rounded-lg border bg-muted/30 px-3 py-1.5 transition-colors hover:bg-muted/50"
              >
                <UserIdentifier :user="currentUser" />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <!-- 内容区：左个人资料 / 右账号安全 -->
      <div class="grid gap-6 lg:grid-cols-2">
        <!-- 个人资料 -->
        <Card class="h-full border shadow-xs">
          <CardHeader>
            <div class="flex items-center gap-2">
              <UserRoundIcon class="size-4 text-muted-foreground" />
              <CardTitle class="text-sm font-semibold">个人资料</CardTitle>
            </div>
            <CardDescription class="mt-1 text-xs">
              维护真实姓名、联系方式与头像，修改会实时反映在上方名片。
            </CardDescription>
          </CardHeader>

          <Separator />

          <CardContent class="flex flex-col gap-5 pt-5">
            <FieldGroup>
              <Field :data-invalid="Boolean(realNameError)">
                <FieldLabel for="f-name" class="text-xs font-medium">
                  真实姓名 <span class="ml-0.5 text-destructive">*</span>
                </FieldLabel>
                <Input
                  id="f-name"
                  v-model="realName"
                  placeholder="与学籍 / 人事档案一致"
                  :aria-invalid="Boolean(realNameError)"
                  @input="markDirty('realName')"
                  @blur="markTouched('realName')"
                />
                <FieldError
                  v-if="realNameError"
                  :errors="[realNameError]"
                  class="text-[11px] font-normal"
                />
                <FieldDescription v-else class="text-[11px]">
                  用于课题申报、论文评审与记录署名。
                </FieldDescription>
              </Field>

              <Field :data-invalid="Boolean(phoneError)">
                <FieldLabel for="f-phone" class="text-xs font-medium">
                  联系电话 <span class="ml-1 font-normal text-muted-foreground">（选填）</span>
                </FieldLabel>
                <div class="relative">
                  <PhoneIcon
                    class="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    id="f-phone"
                    v-model="phone"
                    placeholder="13800000000"
                    class="pl-8"
                    :aria-invalid="Boolean(phoneError)"
                    @input="markDirty('phone')"
                    @blur="markTouched('phone')"
                  />
                </div>
                <FieldError
                  v-if="phoneError"
                  :errors="[phoneError]"
                  class="text-[11px] font-normal"
                />
                <FieldDescription v-else class="text-[11px]">
                  留空保存即可解绑手机号。
                </FieldDescription>
              </Field>
            </FieldGroup>

            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between">
                <Label class="text-xs font-medium">头像</Label>
                <div class="flex items-center gap-1.5">
                  <Button
                    v-if="uploadingAvatar"
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="h-6 cursor-pointer gap-1 px-2 text-[11px] text-destructive hover:text-destructive"
                    @click="cancelAvatarUpload"
                  >
                    <XIcon class="size-3" />
                    取消上传 ({{ avatarUploadProgress }}%)
                  </Button>
                  <Button
                    v-else
                    type="button"
                    variant="outline"
                    size="sm"
                    class="h-6 cursor-pointer gap-1 px-2 text-[11px]"
                    @click="triggerAvatarPicker"
                  >
                    <UploadIcon class="size-3" />
                    上传图片
                  </Button>
                </div>
              </div>
              <div
                v-if="uploadingAvatar"
                class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                :aria-valuenow="avatarUploadProgress"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div
                  class="h-full bg-primary transition-all duration-150"
                  :style="{ width: `${avatarUploadProgress}%` }"
                />
              </div>
              <div class="relative py-1">
                <UserAvatar
                  :src="previewAvatar"
                  alt="头像预览"
                  :fallback="avatarFallback"
                  class="size-14 rounded-md border bg-muted ring-1 ring-border"
                  fallback-class="rounded-md text-xs font-medium text-muted-foreground"
                />
              </div>
              <p class="text-[11px] text-muted-foreground">
                仅支持上传 JPEG、PNG 或 WebP 图片，最大 2MB；上传成功后立即生效。
              </p>
            </div>

            <div class="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-xs">
              <MailIcon class="size-3.5 shrink-0 text-muted-foreground" />
              <span class="text-muted-foreground">绑定邮箱</span>
              <span class="min-w-0 flex-1 truncate font-mono font-medium text-foreground">
                {{ boundEmail || '未绑定' }}
              </span>
              <Badge
                v-if="!hasBoundEmail"
                variant="outline"
                class="border-amber-500/30 text-[10px] text-amber-600 dark:text-amber-400"
              >
                待绑定
              </Badge>
            </div>
          </CardContent>

          <CardFooter class="mt-auto flex items-center justify-between py-4">
            <Button
              variant="ghost"
              size="sm"
              class="h-8 cursor-pointer gap-1.5 text-xs text-muted-foreground"
              :disabled="savingProfile || !isDirty"
              @click="handleReset"
            >
              <RotateCcwIcon class="size-3.5" />
              放弃修改
            </Button>
            <Button
              size="sm"
              class="h-8 gap-1.5 text-xs"
              :disabled="savingProfile || !isDirty"
              @click="handleSaveProfile"
            >
              <Spinner v-if="savingProfile" />
              <SaveIcon v-else class="size-3.5" />
              {{ savingProfile ? '保存中…' : '保存更改' }}
            </Button>
          </CardFooter>
        </Card>

        <!-- 账号安全 -->
        <Card class="h-full border shadow-xs">
          <CardHeader>
            <div class="flex items-center gap-2">
              <ShieldCheckIcon class="size-4 text-muted-foreground" />
              <CardTitle class="text-sm font-semibold">账号安全</CardTitle>
            </div>
            <CardDescription class="mt-1 text-xs">
              密码与邮箱是账号身份的核心凭证，请在此统一管理。
            </CardDescription>
          </CardHeader>

          <Tabs default-value="password">
            <div class="px-6">
              <TabsList class="grid w-full grid-cols-2">
                <TabsTrigger value="password">修改密码</TabsTrigger>
                <TabsTrigger value="email">换绑邮箱</TabsTrigger>
              </TabsList>
            </div>

            <!-- 修改密码 -->
            <TabsContent value="password" class="mt-0">
              <Separator />
              <CardContent class="flex flex-col gap-5 pt-5">
                <!-- 核验邮箱状态（保留原有样式） -->
                <div class="flex flex-col gap-1.5">
                  <Label class="text-xs font-medium">核验邮箱</Label>
                  <div class="flex items-center gap-2">
                    <div
                      v-if="hasBoundEmail"
                      class="flex shrink-0 items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400"
                    >
                      <ShieldCheckIcon class="size-3.5" />
                      <span>已验证</span>
                    </div>
                    <div
                      v-else
                      class="flex shrink-0 items-center gap-1 text-xs text-amber-600 dark:text-amber-400"
                    >
                      <MailWarningIcon class="size-3.5" />
                      <span>待绑定</span>
                    </div>
                  </div>
                  <p v-if="!hasBoundEmail" class="text-[11px] text-muted-foreground">
                    当前邮箱已解绑，无法接收改密验证码。请先在「换绑邮箱」中完成绑定。
                  </p>
                </div>

                <!-- 发送验证码：全站通用邮件动效组件 -->
                <MailSendCard
                  ref="pwdMailCard"
                  compact
                  await-confirmation
                  email-readonly
                  hide-label
                  :model-value="boundEmail"
                  :sending="pwdSending || activeMailAction === 'pwd'"
                  :sending-label="t('registerForm.emailCode.sending')"
                  :cooldown="120"
                  submit-label="获取验证码"
                  success-title="验证码已发送"
                  resend-label="重新获取验证码"
                  wait-label="__SECONDS__ 秒后重发"
                  @send="handleSendCode"
                  @resend="handleSendCode"
                >
                  <template #success>
                    <div class="flex flex-col gap-1.5">
                      <Label for="f-code" class="text-xs font-medium">
                        邮箱验证码 <span class="ml-0.5 text-destructive">*</span>
                      </Label>
                      <InputOTP
                        id="f-code"
                        v-model="pwdCodeValue"
                        :maxlength="6"
                        :pattern="REGEXP_ONLY_DIGITS"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        class="w-full"
                      >
                        <InputOTPGroup class="w-full">
                          <InputOTPSlot
                            v-for="index in 6"
                            :key="index"
                            :index="index - 1"
                            class="h-9 min-w-0 flex-1 px-0"
                          />
                        </InputOTPGroup>
                      </InputOTP>
                      <p
                        class="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400"
                      >
                        <CheckCircle2Icon class="size-3" />
                        验证码已发送，请在 120 秒内完成填写
                      </p>
                    </div>
                  </template>
                </MailSendCard>

                <Separator />

                <div class="flex flex-col gap-1.5">
                  <Label for="f-newpwd" class="text-xs font-medium">
                    新密码 <span class="ml-0.5 text-destructive">*</span>
                  </Label>
                  <div class="relative">
                    <Input
                      id="f-newpwd"
                      v-model="newPassword"
                      :type="showNewPwd ? 'text' : 'password'"
                      placeholder="至少 8 位，建议含大小写与数字"
                      class="pr-9"
                    />
                    <button
                      type="button"
                      class="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                      @click="showNewPwd = !showNewPwd"
                    >
                      <EyeOffIcon v-if="showNewPwd" class="size-4" />
                      <EyeIcon v-else class="size-4" />
                    </button>
                  </div>
                  <div v-if="newPassword" class="flex flex-col gap-1 pt-0.5">
                    <div class="flex items-center justify-between text-[11px]">
                      <span class="text-muted-foreground">安全强度</span>
                      <span class="font-medium" :class="strengthMeta?.text">{{
                        strengthMeta?.label
                      }}</span>
                    </div>
                    <div class="grid h-1 grid-cols-4 gap-1">
                      <div
                        v-for="i in 4"
                        :key="i"
                        class="rounded-full transition-colors duration-200"
                        :class="i <= pwdStrength ? strengthMeta?.bar : 'bg-muted'"
                      />
                    </div>
                  </div>
                </div>

                <div class="flex flex-col gap-1.5">
                  <Label for="f-confirmpwd" class="text-xs font-medium">
                    确认新密码 <span class="ml-0.5 text-destructive">*</span>
                  </Label>
                  <div class="relative">
                    <Input
                      id="f-confirmpwd"
                      v-model="confirmPassword"
                      :type="showConfirmPwd ? 'text' : 'password'"
                      placeholder="再次输入新密码"
                      class="pr-9"
                    />
                    <button
                      type="button"
                      class="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                      @click="showConfirmPwd = !showConfirmPwd"
                    >
                      <EyeOffIcon v-if="showConfirmPwd" class="size-4" />
                      <EyeIcon v-else class="size-4" />
                    </button>
                  </div>
                  <div class="min-h-[18px] text-[11px]">
                    <p
                      v-if="confirmPassword && newPassword !== confirmPassword"
                      class="flex items-center gap-1 text-destructive"
                    >
                      <AlertCircleIcon class="size-3" />
                      两次输入的密码不一致
                    </p>
                    <p
                      v-else-if="confirmPassword && newPassword === confirmPassword"
                      class="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"
                    >
                      <CheckCircle2Icon class="size-3" />
                      密码一致
                    </p>
                  </div>
                </div>
                <Alert class="border-dashed bg-muted/30 py-2.5">
                  <InfoIcon class="size-4" />
                  <AlertDescription class="text-xs text-muted-foreground">
                    修改密码后需要使用新密码重新登录，当前会话不会立即失效。
                  </AlertDescription>
                </Alert>
              </CardContent>

              <CardFooter class="mt-auto flex justify-end py-4">
                <Button
                  size="sm"
                  class="h-8 cursor-pointer gap-1.5 text-xs"
                  :disabled="!canSubmitPwd"
                  @click="handleSavePwd"
                >
                  <Spinner v-if="resettingPassword" />
                  <LockIcon v-else class="size-3.5" />
                  {{ resettingPassword ? '提交中…' : '更新密码' }}
                </Button>
              </CardFooter>
            </TabsContent>

            <!-- 换绑邮箱 -->
            <TabsContent value="email" class="mt-0">
              <Separator />

              <CardContent class="flex flex-col gap-5 pt-5">
                <!-- 流程进度 -->
                <Stepper :model-value="emailStep" class="w-full py-1">
                  <StepperItem
                    v-for="(item, index) in emailSteps"
                    :key="item.step"
                    :step="item.step"
                    class="min-w-0 flex-1"
                  >
                    <StepperTrigger
                      class="pointer-events-none w-full"
                      aria-disabled="true"
                      tabindex="-1"
                    >
                      <StepperIndicator class="size-7 text-[11px]">{{
                        item.step
                      }}</StepperIndicator>
                      <StepperTitle
                        class="max-w-20 truncate text-[11px] font-medium text-muted-foreground"
                      >
                        {{ item.title }}
                      </StepperTitle>
                    </StepperTrigger>
                    <StepperSeparator
                      v-if="index < emailSteps.length - 1"
                      class="mt-3.5 h-px flex-1 self-start"
                    />
                  </StepperItem>
                </Stepper>

                <Alert v-if="emailChangeToken" class="border-primary/20 bg-primary/5 py-2.5">
                  <ShieldCheckIcon />
                  <AlertDescription class="text-xs">
                    身份已验证，请在
                    <span class="font-mono font-semibold tabular-nums"
                      >{{ Math.floor(tokenSecondsLeft / 60) }}:{{
                        String(tokenSecondsLeft % 60).padStart(2, '0')
                      }}</span
                    >
                    内完成换绑。
                  </AlertDescription>
                </Alert>

                <Alert v-else-if="!hasBoundEmail" class="border-amber-500/25 bg-amber-500/5 py-2.5">
                  <MailWarningIcon />
                  <AlertDescription class="text-xs">
                    当前账号未绑定邮箱。验证当前密码后即可直接绑定新邮箱，无需执行解绑步骤。
                  </AlertDescription>
                </Alert>

                <!-- 步骤 1：验证当前密码 -->
                <div v-if="emailStep === 1" class="flex flex-col gap-4">
                  <div class="flex flex-col gap-1.5">
                    <Label for="f-current-pwd" class="text-xs font-medium">
                      当前登录密码 <span class="ml-0.5 text-destructive">*</span>
                    </Label>
                    <div class="relative">
                      <Input
                        id="f-current-pwd"
                        v-model="currentPassword"
                        :type="showCurrentPassword ? 'text' : 'password'"
                        placeholder="请输入当前密码以验证身份"
                        class="pr-9"
                        @keyup.enter="canVerifyPassword && handleVerifyPassword()"
                      />
                      <button
                        type="button"
                        class="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                        @click="showCurrentPassword = !showCurrentPassword"
                      >
                        <EyeOffIcon v-if="showCurrentPassword" class="size-4" />
                        <EyeIcon v-else class="size-4" />
                      </button>
                    </div>
                    <p class="text-[11px] text-muted-foreground">
                      验证通过后获得 10 分钟有效期的换绑凭证。
                    </p>
                  </div>

                  <div class="flex items-center justify-between gap-3">
                    <p class="text-[11px] text-muted-foreground">验证仅用于确认是本人在操作。</p>
                    <Button
                      size="sm"
                      class="h-8 cursor-pointer gap-1.5 text-xs"
                      :disabled="!canVerifyPassword"
                      @click="handleVerifyPassword"
                    >
                      <Spinner v-if="verifyingPassword" />
                      <ShieldCheckIcon v-else class="size-3.5" />
                      {{ verifyingPassword ? '验证中…' : '验证并继续' }}
                    </Button>
                  </div>
                </div>

                <!-- 步骤 2：解绑原邮箱 -->
                <div v-else-if="emailStep === 2" class="flex flex-col gap-4">
                  <div class="flex flex-col gap-1.5 rounded-md border bg-muted/30 px-3 py-3">
                    <span class="text-[11px] font-medium text-muted-foreground"
                      >即将解绑的原邮箱</span
                    >
                    <span class="truncate font-mono text-sm font-medium text-foreground">{{
                      boundEmail
                    }}</span>
                  </div>
                  <Alert class="border-amber-500/25 bg-amber-500/5 py-2.5">
                    <MailWarningIcon />
                    <AlertDescription class="text-xs">
                      解绑后原邮箱将无法用于登录和找回密码。请在凭证有效期内完成新邮箱绑定。
                    </AlertDescription>
                  </Alert>
                  <div class="flex items-center justify-between gap-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      class="h-8 cursor-pointer gap-1.5 text-xs text-muted-foreground"
                      @click="resetEmailChangeFlow()"
                    >
                      <RotateCcwIcon class="size-3.5" />
                      取消换绑
                    </Button>
                    <Button
                      size="sm"
                      class="h-8 cursor-pointer gap-1.5 text-xs"
                      :disabled="unbindingEmail"
                      @click="handleUnbindEmail"
                    >
                      <Spinner v-if="unbindingEmail" />
                      <ArrowRightIcon v-else class="size-3.5" />
                      {{ unbindingEmail ? '解绑中…' : '解绑原邮箱' }}
                    </Button>
                  </div>
                </div>
                <!-- 步骤 3：验证新邮箱并绑定（全站通用邮件动效组件） -->
                <div v-else-if="emailStep === 3" class="flex flex-col gap-4">
                  <div class="flex flex-col gap-1.5">
                    <Label for="f-new-email" class="text-xs font-medium">
                      新邮箱地址 <span class="ml-0.5 text-destructive">*</span>
                    </Label>
                    <p class="text-[11px] text-muted-foreground">
                      该邮箱将作为新的登录标识，不能与其他账号重复。
                    </p>
                  </div>
                  <MailSendCard
                    ref="bindMailCard"
                    compact
                    await-confirmation
                    :model-value="newEmail"
                    :sending="bindSending || activeMailAction === 'bind'"
                    :sending-label="t('registerForm.emailCode.sending')"
                    :cooldown="120"
                    submit-label="获取验证码"
                    success-title="验证码已发送"
                    resend-label="重新获取验证码"
                    wait-label="__SECONDS__ 秒后重发"
                    @update:model-value="(v: string) => (newEmail = v)"
                    @send="handleSendBindCode"
                    @resend="handleSendBindCode"
                  >
                    <template #success>
                      <div class="flex flex-col gap-1.5">
                        <Label for="f-bind-code" class="text-xs font-medium">
                          邮箱验证码 <span class="ml-0.5 text-destructive">*</span>
                        </Label>
                        <InputOTP
                          id="f-bind-code"
                          v-model="bindCodeValue"
                          :maxlength="6"
                          :pattern="REGEXP_ONLY_DIGITS"
                          inputmode="numeric"
                          autocomplete="one-time-code"
                          class="w-full"
                        >
                          <InputOTPGroup class="w-full">
                            <InputOTPSlot
                              v-for="index in 6"
                              :key="index"
                              :index="index - 1"
                              class="h-9 min-w-0 flex-1 px-0"
                            />
                          </InputOTPGroup>
                        </InputOTP>
                        <p
                          class="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400"
                        >
                          <CheckCircle2Icon class="size-3" />
                          验证码已发送至新邮箱，请及时填写
                        </p>
                      </div>
                    </template>
                  </MailSendCard>

                  <div class="flex items-center justify-between gap-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      class="h-8 cursor-pointer gap-1.5 text-xs text-muted-foreground"
                      @click="resetEmailChangeFlow()"
                    >
                      <RotateCcwIcon class="size-3.5" />
                      重新开始
                    </Button>
                    <Button
                      size="sm"
                      class="h-8 cursor-pointer gap-1.5 text-xs"
                      :disabled="!canBindEmail"
                      @click="handleBindEmail"
                    >
                      <Spinner v-if="bindingEmail" />
                      <ShieldCheckIcon v-else class="size-3.5" />
                      {{ bindingEmail ? '绑定中…' : '校验并绑定' }}
                    </Button>
                  </div>
                </div>

                <!-- 步骤 4：完成 -->
                <div
                  v-else
                  class="flex flex-col items-center gap-3 rounded-md border border-emerald-500/20 bg-emerald-500/5 px-4 py-7 text-center"
                >
                  <div
                    class="flex size-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  >
                    <CheckCircle2Icon class="size-5" />
                  </div>
                  <div class="flex flex-col gap-1">
                    <p class="text-sm font-semibold text-foreground">新邮箱已绑定</p>
                    <p class="truncate font-mono text-xs text-muted-foreground">{{ boundEmail }}</p>
                  </div>
                  <p class="text-[11px] text-muted-foreground">
                    现在可以使用该邮箱登录或找回密码。
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    class="mt-1 h-8 cursor-pointer text-xs"
                    @click="resetEmailChangeFlow()"
                  >
                    完成
                  </Button>
                </div>

                <Separator v-if="emailStep !== 4" />

                <Alert v-if="emailStep !== 4" class="py-2.5">
                  <ShieldCheckIcon />
                  <AlertDescription class="text-xs">
                    换绑期间请保持当前登录状态；每一步都会实时校验凭证，过期后可重新验证密码继续。
                  </AlertDescription>
                </Alert>
              </CardContent>
            </TabsContent>
          </Tabs>
        </Card>
      </div>
    </div>

    <CaptchaVerify
      ref="captchaRef"
      :trigger="false"
      @success="handleVerified"
      @error="handleCaptchaError"
      @close="handleCaptchaClose"
    />
  </BasicPage>
</template>
