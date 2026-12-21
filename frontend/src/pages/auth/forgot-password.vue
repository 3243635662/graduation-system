<script setup lang="ts">
import CaptchaVerify from '@/components/human-verify.vue'
import MailSendCard from '@/components/mail-send-card.vue'
import { Button } from '@/components/ui/button'
import { useEmailCode } from '@/composables/use-email-code'
import { sendResetPasswordCode } from '@/services/api/auth.api'
import { useCaptchaSettingsStore } from '@/stores/captcha-settings'
import type { HvError } from '@/types/hv'
import { sendEmailCodeSchema } from '@/validators/auth.schema'
import { GraduationCapIcon, ShieldCheckIcon, SparklesIcon } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import AuthShell from './components/auth-shell.vue'

const router = useRouter()
const { t } = useI18n()
const captchaSettings = useCaptchaSettingsStore()

// computed 让特性卡文案随语言切换即时更新
const features = computed(() => [
  {
    icon: SparklesIcon,
    title: t('authShell.forgotPassword.features.security.title'),
    subtitle: t('authShell.forgotPassword.features.security.subtitle'),
  },
  {
    icon: ShieldCheckIcon,
    title: t('authShell.forgotPassword.features.protection.title'),
    subtitle: t('authShell.forgotPassword.features.protection.subtitle'),
  },
  {
    icon: GraduationCapIcon,
    title: t('authShell.forgotPassword.features.support.title'),
    subtitle: t('authShell.forgotPassword.features.support.subtitle'),
  },
])

const card = ref<InstanceType<typeof MailSendCard> | null>(null)
const email = ref('')
const captchaRef = ref<InstanceType<typeof CaptchaVerify> | null>(null)
const pendingEmail = ref<string | null>(null)
const preparing = ref(false)
const captchaSending = ref(false)

const { sending, send, errorKey } = useEmailCode((value, hvTicket) =>
  sendResetPasswordCode({ email: value, hvTicket }),
)

async function runSend(value: string, ticket: string, captchaRequired: boolean): Promise<void> {
  const ok = await send(value, ticket, { captchaEnabled: captchaRequired })
  if (ok) {
    card.value?.markSent()
  } else {
    card.value?.markFailed()
    if (errorKey.value) toast.error(t(errorKey.value))
    if (captchaRequired) captchaRef.value?.reset()
  }
}

async function handleSend(value: string): Promise<void> {
  if (!sendEmailCodeSchema.safeParse({ email: value }).success) {
    card.value?.markInvalid()
    return
  }

  if (pendingEmail.value || preparing.value) return

  email.value = value
  preparing.value = true

  try {
    if (await captchaSettings.isEnabled()) {
      pendingEmail.value = value
      captchaSending.value = true
      captchaRef.value?.show()
      return
    }

    await runSend(value, '', false)
  } finally {
    preparing.value = false
  }
}

async function handleVerified(ticket: string): Promise<void> {
  const value = pendingEmail.value
  pendingEmail.value = null
  captchaSending.value = false

  if (!value) return

  await runSend(value, ticket, true)
}

function handleCaptchaError(error: HvError): void {
  const hadPending = Boolean(pendingEmail.value)
  pendingEmail.value = null
  captchaSending.value = false
  if (hadPending) card.value?.markFailed()
  toast.error(t('captcha.error', { message: error.message }))
}

function handleCaptchaClose(): void {
  if (pendingEmail.value) card.value?.markFailed()
  pendingEmail.value = null
  captchaSending.value = false
}

onMounted(() => {
  void captchaSettings.load()
})
</script>

<template>
  <AuthShell
    background-image="/images/auth/campus-lake.png"
    :hero-title="$t('authShell.forgotPassword.hero.title')"
    :hero-highlight="$t('authShell.forgotPassword.hero.highlight')"
    :hero-tagline="$t('authShell.forgotPassword.hero.tagline')"
    :features="features"
  >
    <div class="w-full max-w-[430px] rounded-[32px] glass-card p-7 sm:p-9 relative overflow-hidden">
      <div class="mb-2">
        <div
          class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold tracking-wider text-primary bg-primary/10 border border-primary/20"
        >
          <span>SECURITY</span>
          <span class="w-3 h-[2px] bg-primary rounded-full" />
        </div>
      </div>

      <div class="mb-4">
        <h2 class="text-2xl sm:text-3xl font-extrabold tracking-tight text-card-foreground">
          {{ $t('forgotPasswordPage.title') }}
        </h2>
        <p class="text-xs sm:text-sm text-muted-foreground mt-1.5 leading-relaxed">
          {{ $t('forgotPasswordPage.description') }}
        </p>
      </div>

      <MailSendCard
        ref="card"
        v-model="email"
        await-confirmation
        :sending="sending || captchaSending || preparing"
        :sending-label="$t('registerForm.emailCode.sending')"
        :cooldown="60"
        :submit-label="$t('forgotPasswordPage.send')"
        :success-title="$t('forgotPasswordPage.successTitle')"
        :resend-label="$t('forgotPasswordPage.resend')"
        :wait-label="$t('forgotPasswordPage.wait')"
        :change-label="$t('forgotPasswordPage.change')"
        @send="handleSend"
        @resend="handleSend"
      />

      <CaptchaVerify
        ref="captchaRef"
        :trigger="false"
        @success="handleVerified"
        @error="handleCaptchaError"
        @close="handleCaptchaClose"
      />

      <Button
        variant="ghost"
        class="mt-2 w-full h-11 rounded-xl text-sm font-semibold"
        @click="router.push('/auth/sign-in')"
      >
        {{ $t('forgotPasswordPage.backToSignIn') }}
      </Button>
    </div>
  </AuthShell>
</template>
