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
import { Input } from '@/components/ui/input'
import { useEmailCode } from '@/composables/use-email-code'
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime } from '@/lib/format'
import * as batchesApi from '@/services/api/graduation-batches.api'
import type { RecycledGraduationBatchItem } from '@/services/types/graduation-batch.type'
import { useAuthStore } from '@/stores/auth'
import { RotateCcwIcon, Trash2Icon } from '@lucide/vue'
import { ref } from 'vue'
import { toast } from 'vue-sonner'

const authStore = useAuthStore()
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

const columns: DataTableColumn[] = [
  { key: 'code', title: '批次编码', width: '16%' },
  { key: 'name', title: '批次名称', width: '24%' },
  { key: 'academicYear', title: '学年', width: '10%', align: 'center' },
  { key: 'deletedAt', title: '移入时间', width: '18%' },
  { key: 'daysLeft', title: '剩余保留', width: '12%', align: 'center' },
  { key: 'actions', title: '操作', width: '20%', align: 'center' },
]

const purgeOpen = ref(false)
const purgeTarget = ref<RecycledGraduationBatchItem | null>(null)
const purgeCode = ref('')

// email 参数只用于满足 composable 的交互校验；真实收件人由后端从环境变量读取
const purgeCodeFlow = useEmailCode(async () => {
  const id = purgeTarget.value?.id

  if (!id) throw new Error('未选择批次')

  return batchesApi.requestBatchPurgeCode(id)
})

function openPurge(row: RecycledGraduationBatchItem): void {
  purgeTarget.value = row
  purgeCode.value = ''
  purgeCodeFlow.reset()
  purgeOpen.value = true
}

async function sendCode(): Promise<void> {
  const ok = await purgeCodeFlow.send(authStore.user?.email ?? '')

  if (ok) toast.success('验证码已发送到超级管理员邮箱')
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
      <Button variant="outline" :disabled="refreshing" @click="refresh">
        <RotateCcwIcon :class="refreshing && 'animate-spin'" />
        刷新
      </Button>
    </template>

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      :error="error"
      :total="total"
      :page="page"
      :page-size="pageSize"
      table-class="table-fixed"
      empty-title="回收站是空的"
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
        <span class="tabular-nums">{{ row.academicYear }}</span>
      </template>

      <template #cell-deletedAt="{ row }">
        <span class="text-muted-foreground">{{ formatDateTime(row.deletedAt) }}</span>
      </template>

      <template #cell-daysLeft="{ row }">
        <Badge variant="secondary">{{ row.daysLeft }} 天</Badge>
      </template>

      <template #cell-actions="{ row }">
        <div class="flex flex-wrap items-center justify-center gap-1">
          <Button variant="ghost" size="sm" :disabled="submitting" @click="handleRestore(row)">
            <RotateCcwIcon />
            恢复
          </Button>
          <Button
            variant="ghost"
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
            <div class="flex items-center gap-2">
              <Input
                id="purge-email-code"
                v-model="purgeCode"
                inputmode="numeric"
                maxlength="6"
                autocomplete="one-time-code"
                class="font-mono tracking-widest"
                placeholder="6 位数字"
                @keyup.enter="submitPurge"
              />
              <Button variant="outline" :disabled="!purgeCodeFlow.canSend.value" @click="sendCode">
                {{
                  purgeCodeFlow.sending.value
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
  </BasicPage>
</template>
