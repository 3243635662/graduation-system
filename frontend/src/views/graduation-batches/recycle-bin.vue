<script setup lang="ts">
/**
 * 毕业批次回收站 /graduation-batch-recycle-bin
 *
 * - 只展示 30 天内的软删除批次，访问时后端自动清理到期记录；
 * - 恢复需要批次删除权限；
 * - 永久删除需要发送到超级管理员邮箱的六位验证码。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import CaptchaVerify from '@/components/human-verify.vue'
import RefreshButton from '@/components/refresh-button.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { useEmailCode } from '@/composables/use-email-code'
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import * as batchesApi from '@/services/api/graduation-batches.api'
import type { RecycledGraduationBatchItem } from '@/services/types/graduation-batch.type'
import { useAuthStore } from '@/stores/auth'
import { useCaptchaSettingsStore } from '@/stores/captcha-settings'
import type { HvError } from '@/types/hv'
import { sendEmailCodeSchema } from '@/validators/auth.schema'
import {
  ArchiveIcon,
  ClockIcon,
  LightbulbIcon,
  ShieldCheckIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from '@lucide/vue'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { REGEXP_ONLY_DIGITS } from 'vue-input-otp'
import { toast } from 'vue-sonner'

import RecycleIllustration from './components/recycle-illustration.vue'

const authStore = useAuthStore()
const captchaSettings = useCaptchaSettingsStore()
const { t } = useI18n()
const { submitting, submit } = useSubmitAction()

const {
  rows,
  total,
  page,
  pageSize,
  loading,
  refreshing,
  error,
  refresh,
  changePage,
  changePageSize,
} = useListQuery<RecycledGraduationBatchItem, Record<string, never>>({
  fetcher: (params) => batchesApi.listRecycledGraduationBatches(params),
  filters: () => ({}),
})

/** 接口只提供当前页数据，因此“即将过期”只统计本页，不冒充全站统计。 */
const expiringOnPage = computed(() => rows.value.filter((row) => row.daysLeft <= 7).length)

function daysLeftDotClass(daysLeft: number): string {
  if (daysLeft <= 3) return 'recycle-days-urgent'
  if (daysLeft <= 7) return 'recycle-days-warning'

  return 'recycle-days-ok'
}

const columns: DataTableColumn[] = [
  { key: 'code', title: '批次编码', width: '16%' },
  { key: 'name', title: '批次名称', width: '24%' },
  { key: 'academicYear', title: '对应学年', width: '12%', align: 'center' },
  { key: 'deletedAt', title: '移入时间', width: '18%' },
  { key: 'daysLeft', title: '剩余保留时间', width: '14%', align: 'center' },
  { key: 'actions', title: '操作', width: '20%', align: 'center' },
]

const purgeOpen = ref(false)
const purgeTarget = ref<RecycledGraduationBatchItem | null>(null)
const purgeCode = ref('')
const captchaRef = ref<InstanceType<typeof CaptchaVerify> | null>(null)
const captchaPending = ref(false)
const preparingCaptcha = ref(false)

// email 参数只用于满足 composable 的交互校验；真实收件人由后端从环境变量读取
const purgeCodeFlow = useEmailCode(async (_email, hvTicket) => {
  const id = purgeTarget.value?.id

  if (!id) throw new Error('未选择批次')

  return batchesApi.requestBatchPurgeCode(id, hvTicket)
})

function openPurge(row: RecycledGraduationBatchItem): void {
  purgeTarget.value = row
  purgeCode.value = ''
  purgeCodeFlow.reset()
  purgeOpen.value = true
}

async function runPurgeSend(ticket: string, captchaRequired: boolean): Promise<void> {
  const ok = await purgeCodeFlow.send(authStore.user?.email ?? '', ticket, {
    captchaEnabled: captchaRequired,
  })

  if (ok) {
    toast.success('验证码已发送到超级管理员邮箱')
  } else {
    if (purgeCodeFlow.errorKey.value) toast.error(t(purgeCodeFlow.errorKey.value))
    if (captchaRequired) captchaRef.value?.reset()
  }
}

async function sendCode(): Promise<void> {
  const email = authStore.user?.email ?? ''

  if (!sendEmailCodeSchema.safeParse({ email }).success) {
    toast.error(t('registerForm.emailCode.invalidEmail'))
    return
  }

  if (captchaPending.value || preparingCaptcha.value) return
  preparingCaptcha.value = true

  try {
    if (await captchaSettings.isEnabled()) {
      captchaPending.value = true
      captchaRef.value?.show()
      return
    }

    await runPurgeSend('', false)
  } finally {
    preparingCaptcha.value = false
  }
}

async function handleCaptchaSuccess(ticket: string): Promise<void> {
  captchaPending.value = false
  await runPurgeSend(ticket, true)
}

function handleCaptchaError(err: HvError): void {
  captchaPending.value = false
  toast.error(t('captcha.error', { message: err.message }))
}

function handleCaptchaClose(): void {
  captchaPending.value = false
}

function handleRestore(row: RecycledGraduationBatchItem): void {
  void submit(() => batchesApi.restoreGraduationBatch(row.id), {
    success: '批次已恢复',
    onSuccess: () => void refresh(),
  })
}

function submitPurge(): void {
  const target = purgeTarget.value

  if (!target) return

  void submit(() => batchesApi.purgeGraduationBatch(target.id, { emailCode: purgeCode.value }), {
    success: '批次已永久删除',
    onSuccess: () => {
      purgeOpen.value = false
      purgeTarget.value = null
      void refresh()
    },
  })
}
</script>

<template>
  <BasicPage
    title="批次回收站"
    description="软删除的批次保留 30 天，期间可恢复；永久删除需要超级管理员邮箱验证码。"
  >
    <template #actions>
      <RefreshButton :loading="refreshing" @click="refresh" />
    </template>
    <div class="flex flex-col gap-4">
      <Alert class="recycle-notice py-4">
        <LightbulbIcon class="recycle-notice-accent" />
        <AlertTitle>批次回收站规则</AlertTitle>
        <AlertDescription>
          软删除的批次保留 30 天，过期后系统自动永久删除；超级管理员可在此恢复或彻底清除。
        </AlertDescription>

        <!-- 包一层 div：Alert 的 [&>svg]:size-4 会把直系 svg 压成 16px -->
        <div class="recycle-notice-accent absolute top-3 right-5 hidden w-44 lg:block">
          <RecycleIllustration class="w-full" />
        </div>

        <div class="stagger-children col-start-2 mt-3 grid gap-2 sm:grid-cols-3 lg:pr-48">
          <div class="recycle-notice-tile flex items-center gap-3 rounded-md border px-3 py-2">
            <ArchiveIcon class="recycle-notice-accent shrink-0" />
            <div class="min-w-0">
              <p class="text-xs text-muted-foreground">回收站总计</p>
              <p class="text-lg font-semibold leading-tight tabular-nums">
                {{ total }}
                <span class="text-xs font-normal text-muted-foreground">个批次</span>
              </p>
            </div>
          </div>

          <div class="recycle-notice-tile flex items-center gap-3 rounded-md border px-3 py-2">
            <TriangleAlertIcon class="recycle-notice-accent shrink-0" />
            <div class="min-w-0">
              <p class="text-xs text-muted-foreground">即将过期（本页）</p>
              <p class="text-lg font-semibold leading-tight tabular-nums">
                {{ expiringOnPage }}
                <span class="text-xs font-normal text-muted-foreground">个 · 少于 7 天</span>
              </p>
            </div>
          </div>

          <div class="recycle-notice-tile flex items-center gap-3 rounded-md border px-3 py-2">
            <ClockIcon class="recycle-notice-accent shrink-0" />
            <div class="min-w-0">
              <p class="text-xs text-muted-foreground">保留期限</p>
              <p class="text-lg font-semibold leading-tight tabular-nums">
                30
                <span class="text-xs font-normal text-muted-foreground">天 · 到期自动清除</span>
              </p>
            </div>
          </div>
        </div>
      </Alert>

      <p class="text-sm text-muted-foreground">
        当前暂存
        <span class="font-medium tabular-nums text-foreground">{{ total }}</span>
        个批次
      </p>

      <DataTable
        :columns="columns"
        :rows="rows"
        :loading="loading"
        :error="error"
        :total="total"
        :page="page"
        :page-size="pageSize"
        table-class="table-fixed"
        cell-class="px-3"
        empty-title="回收站空空如也"
        empty-description="被删除的毕业批次会在这里保留 30 天。"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-code="{ row }">
          <span class="font-mono text-xs">{{ row.code }}</span>
        </template>

        <template #cell-name="{ row }">
          <span class="font-medium">{{ row.name }}</span>
        </template>

        <template #cell-academicYear="{ row }">
          <Badge variant="secondary" class="tabular-nums">{{ row.academicYear }} 学年</Badge>
        </template>

        <template #cell-deletedAt="{ row }">
          <span class="text-muted-foreground">{{ formatDateTime(row.deletedAt) }}</span>
        </template>

        <template #cell-daysLeft="{ row }">
          <Badge variant="secondary" class="gap-1.5 tabular-nums">
            <span :class="cn('size-1.5 rounded-full', daysLeftDotClass(row.daysLeft))" />
            剩余 {{ row.daysLeft }} 天
          </Badge>
        </template>

        <template #cell-actions="{ row }">
          <div class="flex flex-wrap items-center justify-center gap-1">
            <Button variant="outline" size="sm" :disabled="submitting" @click="handleRestore(row)">
              <RotateCcwIcon data-icon="inline-start" />
              恢复
            </Button>
            <Button
              variant="outline"
              size="sm"
              class="danger-icon-bright hover:danger-icon-bright"
              :disabled="submitting"
              @click="openPurge(row)"
            >
              <Trash2Icon data-icon="inline-start" />
              永久删除
            </Button>
          </div>
        </template>
      </DataTable>

      <p class="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheckIcon class="size-3.5" />
        彻底删除需要超级管理员二次验证，数据删除后无法找回，请谨慎操作。
      </p>
    </div>

    <Dialog v-model:open="purgeOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>永久删除毕业批次</DialogTitle>
          <DialogDescription>
            此操作不可撤销：批次、学生参与关系和导入记录会被一并删除。验证码将发送到超级管理员邮箱。
          </DialogDescription>
        </DialogHeader>

        <div v-if="purgeTarget" class="flex flex-col gap-4 text-sm">
          <div class="rounded-md border p-3">
            <p class="font-medium">{{ purgeTarget.name }}</p>
            <p class="mt-1 font-mono text-xs text-muted-foreground">
              {{ purgeTarget.code }} · {{ purgeTarget.academicYear }} 学年
            </p>
          </div>

          <Field>
            <FieldLabel for="purge-email-code">超级管理员邮箱验证码</FieldLabel>
            <div class="flex flex-wrap items-center gap-2">
              <InputOTP
                id="purge-email-code"
                v-model="purgeCode"
                :maxlength="6"
                :pattern="REGEXP_ONLY_DIGITS"
                inputmode="numeric"
                autocomplete="one-time-code"
                :disabled="submitting"
              >
                <InputOTPGroup>
                  <InputOTPSlot v-for="index in 6" :key="index" :index="index - 1" class="w-8" />
                </InputOTPGroup>
              </InputOTP>
              <Button
                variant="outline"
                :disabled="!purgeCodeFlow.canSend.value || captchaPending || preparingCaptcha"
                @click="sendCode"
              >
                {{
                  purgeCodeFlow.sending.value || captchaPending || preparingCaptcha
                    ? '发送中…'
                    : purgeCodeFlow.secondsLeft.value > 0
                      ? `${purgeCodeFlow.secondsLeft.value}s 后重发`
                      : '发送验证码'
                }}
              </Button>
            </div>
            <FieldDescription v-if="purgeCodeFlow.sent.value">
              验证码已发送到超级管理员邮箱，请在有效期内使用。
            </FieldDescription>
          </Field>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="purgeOpen = false">取消</Button>
          <Button
            variant="destructive"
            :disabled="submitting || purgeCode.length !== 6"
            @click="submitPurge"
          >
            确认永久删除
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <CaptchaVerify
      ref="captchaRef"
      :trigger="false"
      @success="handleCaptchaSuccess"
      @error="handleCaptchaError"
      @close="handleCaptchaClose"
    />
  </BasicPage>
</template>
