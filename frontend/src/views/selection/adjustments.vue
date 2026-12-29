<script setup lang="ts">
/**
 * 调剂与退出 /selection/adjustments
 *
 * 学生本人或目标指导教师对涉及自己的调剂单进行确认/拒绝；
 * 学生可申请退出本轮双向选择（需管理员审批后才生效）。
 */
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime } from '@/lib/format'
import {
  ADJUSTMENT_STATUS_LABEL,
  EXIT_STATUS_LABEL,
  confirmAdjustment,
  getMyPreference,
  listMyAdjustments,
  proposeMyExit,
} from '@/services/api/selection.api'
import type { ManualAdjustmentItem, SelectionExitRecordItem } from '@graduation/shared'
import { onMounted, ref } from 'vue'
const { submitting, submit: runAction } = useSubmitAction()

const loading = ref(true)
const list = ref<ManualAdjustmentItem[]>([])
const lastExit = ref<SelectionExitRecordItem | null>(null)

const exitOpen = ref(false)
const exitRoundId = ref('')
const exitReason = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    list.value = await listMyAdjustments()
  } finally {
    loading.value = false
  }
}

onMounted(load)

async function decide(id: string, decision: 'ACCEPT' | 'REJECT'): Promise<void> {
  await runAction(
    async () => {
      await confirmAdjustment(id, { decision })
      await load()
    },
    { success: decision === 'ACCEPT' ? '已确认调剂方案' : '已拒绝调剂方案' },
  )
}

async function submitExit(): Promise<void> {
  await runAction(
    async () => {
      lastExit.value = await proposeMyExit({
        roundId: exitRoundId.value.trim(),
        reason: exitReason.value.trim(),
      })
      exitOpen.value = false
    },
    { success: '退出申请已提交，待管理员审批；审批通过前正式处理仍以协调决定为准' },
  )
}

async function openExit(): Promise<void> {
  exitReason.value = ''
  try {
    const pref = await getMyPreference()
    exitRoundId.value = pref.round.id
  } catch {
    exitRoundId.value = ''
  }
  exitOpen.value = true
}
</script>

<template>
  <BasicPage
    title="调剂与退出"
    description="对涉及本人的调剂方案进行确认或拒绝；学生可申请退出双向选择。"
  >
    <template #actions>
      <Button variant="outline" size="sm" @click="openExit">申请退出双选</Button>
      <RefreshButton :disabled="loading" :loading="loading" @click="load" />
    </template>

    <div v-if="lastExit" class="mb-4 rounded-lg border bg-card p-4 text-sm">
      <div class="flex items-center gap-2">
        <StatusBadge
          :label="EXIT_STATUS_LABEL[lastExit.status] ?? lastExit.status"
          tone="info"
          size="sm"
        />
        <span>退出申请：{{ lastExit.reason }}</span>
      </div>
    </div>

    <div v-if="loading" class="text-sm text-muted-foreground">加载中...</div>

    <div v-else class="flex flex-col gap-3">
      <div
        v-if="list.length === 0"
        class="rounded-lg border bg-card p-6 text-sm text-muted-foreground"
      >
        暂无涉及你的调剂方案。
      </div>

      <div v-for="item in list" :key="item.id" class="rounded-lg border bg-card p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-medium">
            {{ item.studentName }}（{{ item.studentNo }}） → {{ item.topicCode }} ·
            {{ item.topicTitle }}
          </div>
          <StatusBadge
            :label="ADJUSTMENT_STATUS_LABEL[item.status] ?? item.status"
            tone="warning"
            size="sm"
          />
        </div>
        <p class="mt-2 text-xs text-muted-foreground">
          提出原因：{{ item.proposedReason }} · {{ formatDateTime(item.createdAt) }}
        </p>
        <p class="mt-1 text-xs text-muted-foreground">
          学生确认：{{
            item.studentConfirmedAt ? formatDateTime(item.studentConfirmedAt) : '未确认'
          }}；教师确认：{{
            item.teacherConfirmedAt ? formatDateTime(item.teacherConfirmedAt) : '未确认'
          }}
        </p>
        <div class="mt-3 flex gap-2">
          <Button
            size="xs"
            :disabled="submitting || item.status === 'REJECTED' || item.status === 'CANCELLED'"
            @click="decide(item.id, 'ACCEPT')"
          >
            确认
          </Button>
          <Button
            size="xs"
            variant="outline"
            :disabled="submitting || item.status === 'REJECTED' || item.status === 'CANCELLED'"
            @click="decide(item.id, 'REJECT')"
          >
            拒绝
          </Button>
        </div>
      </div>
    </div>

    <Dialog v-model:open="exitOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>申请退出双向选择</DialogTitle>
          <DialogDescription
            >需填写当前双向选择轮次 ID
            与原因，提交后由管理员审批。不参加双选不等于退出毕业批次。</DialogDescription
          >
        </DialogHeader>
        <div class="flex flex-col gap-3">
          <Field>
            <FieldLabel>轮次 ID</FieldLabel>
            <Input v-model="exitRoundId" placeholder="在「我的志愿」或管理员处获取轮次 ID" />
          </Field>
          <Field>
            <FieldLabel>退出原因</FieldLabel>
            <Input v-model="exitReason" placeholder="必填" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="exitOpen = false">取消</Button>
          <Button
            :disabled="submitting || !exitRoundId.trim() || !exitReason.trim()"
            @click="submitExit"
          >
            提交申请
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
