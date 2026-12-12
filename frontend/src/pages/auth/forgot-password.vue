<script setup lang="ts">
import MailSendCard from '@/components/mail-send-card.vue'
import { Button } from '@/components/ui/button'
import { useEmailCode } from '@/composables/use-email-code'
import { sendResetPasswordCode } from '@/services/api/auth.api'
import { sendEmailCodeSchema } from '@/validators/auth.schema'
import { GraduationCapIcon, ShieldCheckIcon, SparklesIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import AuthShell from './components/auth-shell.vue'

const router = useRouter()
const { t } = useI18n()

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

const { sending, send } = useEmailCode(sendResetPasswordCode)

async function handleSend(value: string): Promise<void> {
  if (!sendEmailCodeSchema.safeParse({ email: value }).success) {
    card.value?.markInvalid()
    return
  }

  email.value = value
  const ok = await send(value)
  // SMTP 失败时回滚乐观的成功态
  if (!ok) card.value?.markFailed()
}

async function handleResend(value: string): Promise<void> {
  const ok = await send(value)
  if (!ok) card.value?.markFailed()
}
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
        :sending="sending"
        :cooldown="60"
        :submit-label="$t('forgotPasswordPage.send')"
        :success-title="$t('forgotPasswordPage.successTitle')"
        :resend-label="$t('forgotPasswordPage.resend')"
        :wait-label="$t('forgotPasswordPage.wait')"
        :change-label="$t('forgotPasswordPage.change')"
        @send="handleSend"
        @resend="handleResend"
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
