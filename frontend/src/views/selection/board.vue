<script setup lang="ts">
/**
 * 协调与统一发布 /selection/board
 *
 * 双向选择 P5：院系管理员审查匹配建议、处理未匹配学生（人工调剂三方确认或退出/排除审批），
 * 确认所有参与学生有明确终态决定后批次统一发布，正式建立分配与指导关系。
 */
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import StatusBadge from '@/components/status-badge.vue'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDateTime } from '@/lib/format'
import {
  ADJUSTMENT_STATUS_LABEL,
  EXIT_STATUS_LABEL,
  adminDecideAdjustment,
  decideExit,
  getLatestMatch,
  getPublishPreview,
  listAdjustments,
  listExits,
  listSelectionRounds,
  getSelectionRound,
  proposeAdjustment,
  proposeExitByAdmin,
  publishRound,
  saveCoordinationDecisions,
} from '@/services/api/selection.api'
import { listTopics } from '@/services/api/topics.api'
import type {
  ManualAdjustmentItem,
  PublishPreview,
  SelectionExitRecordItem,
  SelectionRoundDetail,
} from '@graduation/shared'
import { PermissionCode } from '@graduation/shared'
import type { SelectionRoundItem, TopicListItem } from '@graduation/shared'
import { CheckIcon, PlayIcon } from '@lucide/vue'
import { onMounted, ref } from 'vue'

const { submitting, submit: runAction } = useSubmitAction()

const rounds = ref<SelectionRoundItem[]>([])
const selectedRoundId = ref('')
const detail = ref<SelectionRoundDetail | null>(null)
const preview = ref<PublishPreview | null>(null)
const adjustments = ref<ManualAdjustmentItem[]>([])
const exits = ref<SelectionExitRecordItem[]>([])
const topics = ref<TopicListItem[]>([])
const publishedResult = ref<{
  assignedCount: number
  exitedCount: number
  publishedAt: string
} | null>(null)

const proposal = ref({ batchStudentId: '', toTopicId: '', reason: '' })
const exitForm = ref({ batchStudentId: '', reason: '' })

const loading = ref(true)

async function loadAll(): Promise<void> {
  loading.value = true
  try {
    const res = await listSelectionRounds({ page: 1, pageSize: 50 })
    rounds.value = res.list
    if (!selectedRoundId.value || !res.list.some((r) => r.id === selectedRoundId.value)) {
      selectedRoundId.value = res.list[0]?.id ?? ''
    }
    await loadRoundData()
  } finally {
    loading.value = false
  }
}

async function loadRoundData(): Promise<void> {
  publishedResult.value = null
  if (!selectedRoundId.value) {
    detail.value = null
    preview.value = null
    return
  }
  const d = await getSelectionRound(selectedRoundId.value)
  detail.value = d
  preview.value = await getPublishPreview(d.id)
  adjustments.value = await listAdjustments(d.batchId)
  exits.value = await listExits(d.id)
  const t = await listTopics({ batchId: d.batchId, status: 'PUBLISHED', page: 1, pageSize: 200 })
  topics.value = t.list
}

onMounted(loadAll)

function onRoundChange(value: unknown): void {
  selectedRoundId.value = String(value)
  void runAction(loadRoundData, { success: '' })
}

async function adoptAllMatches(): Promise<void> {
  if (!selectedRoundId.value) return
  await runAction(
    async () => {
      const overview = await getLatestMatch(selectedRoundId.value)
      const items = overview.results
        .filter((r) => r.outcome === 'MATCHED')
        .map((r) => ({ batchStudentId: r.batchStudentId, decisionType: 'ADOPT_MATCH' as const }))
      if (items.length > 0) await saveCoordinationDecisions(selectedRoundId.value, { items })
      await loadRoundData()
    },
    { success: '已采纳全部匹配建议；未匹配学生请继续人工调剂或退出审批' },
  )
}

async function submitProposal(): Promise<void> {
  if (!selectedRoundId.value) return
  await runAction(
    async () => {
      await proposeAdjustment(selectedRoundId.value, {
        batchStudentId: proposal.value.batchStudentId,
        toTopicId: proposal.value.toTopicId,
        reason: proposal.value.reason,
      })
      proposal.value.reason = ''
      adjustments.value = await listAdjustments(detail.value!.batchId)
    },
    { success: '调剂方案已提出，待学生与目标教师确认' },
  )
}

async function submitExitProposal(): Promise<void> {
  if (!selectedRoundId.value) return
  await runAction(
    async () => {
      await proposeExitByAdmin(selectedRoundId.value, {
        batchStudentId: exitForm.value.batchStudentId,
        exitType: 'ADMIN_EXCLUDE',
        reason: exitForm.value.reason,
      })
      exits.value = await listExits(selectedRoundId.value)
      preview.value = await getPublishPreview(selectedRoundId.value)
    },
    { success: '已提出排除申请，审批通过后可完成该生退出结案' },
  )
}

async function confirmExit(id: string, decision: 'APPROVE' | 'REJECT'): Promise<void> {
  await runAction(
    async () => {
      await decideExit(id, { decision })
      await loadRoundData()
    },
    { success: decision === 'APPROVE' ? '退出已批准' : '已拒绝退出申请' },
  )
}

async function adminDecide(id: string, decision: 'CONFIRM' | 'REJECT'): Promise<void> {
  await runAction(
    async () => {
      await adminDecideAdjustment(id, { decision })
      await loadRoundData()
    },
    { success: decision === 'CONFIRM' ? '管理员已最终确认调剂，待统一发布' : '已驳回调剂方案' },
  )
}

async function submitPublish(): Promise<void> {
  if (!selectedRoundId.value) return
  await runAction(
    async () => {
      publishedResult.value = await publishRound(selectedRoundId.value)
      await loadRoundData()
    },
    { success: '批次统一发布成功，正式课题分配与指导关系已建立' },
  )
}
</script>

<template>
  <BasicPage
    title="协调与统一发布"
    description="审查匹配建议、处理未匹配学生，全员明确终态后统一发布正式分配。"
  >
    <template #actions>
      <Select
        :model-value="selectedRoundId"
        :disabled="loading || rounds.length === 0"
        class="w-64"
        @update:model-value="onRoundChange"
      >
        <SelectTrigger size="sm" class="w-64">
          <SelectValue
            :placeholder="
              loading ? '正在加载轮次…' : rounds.length === 0 ? '暂无可选轮次' : '选择轮次'
            "
          />
        </SelectTrigger>
        <SelectContent>
          <div
            v-if="rounds.length === 0"
            class="px-3 py-2 text-center text-xs text-muted-foreground"
          >
            暂无可选轮次
          </div>
          <SelectItem v-for="r in rounds" :key="r.id" :value="r.id">
            {{ r.batchName }} · 第 {{ r.roundNo }} 轮
          </SelectItem>
        </SelectContent>
      </Select>
      <RefreshButton :disabled="loading" :loading="loading" @click="loadAll" />
    </template>

    <div v-if="loading" class="text-sm text-muted-foreground">加载中...</div>

    <div v-else-if="!detail" class="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
      暂无可用轮次，请先在「轮次与参与范围」中创建。
    </div>

    <div v-else class="flex flex-col gap-4">
      <div
        v-if="publishedResult || detail.publishedAt"
        class="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-4 text-sm text-emerald-800"
      >
        <template v-if="publishedResult">
          已于 {{ formatDateTime(publishedResult.publishedAt) }} 统一发布：正式分配
          {{ publishedResult.assignedCount }} 人，批准退出 {{ publishedResult.exitedCount }} 人。
        </template>
        <template v-else
          >本轮已于 {{ formatDateTime(detail.publishedAt) }} 发布，重复发布操作幂等。</template
        >
      </div>

      <div class="rounded-lg border bg-card p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="font-semibold">发布前检查</h2>
            <StatusBadge
              :label="
                preview?.canPublish
                  ? '全部学生已明确处理'
                  : `待处理 ${preview?.blockers.length ?? 0} 人`
              "
              :tone="preview?.canPublish ? 'success' : 'warning'"
              size="sm"
            />
            <span class="text-xs text-muted-foreground">
              参与双选 {{ preview?.totalParticipants ?? 0 }} 人 · 已就绪
              {{ preview?.readyCount ?? 0 }} 人
            </span>
          </div>
          <div class="flex gap-2">
            <Button
              v-permission="PermissionCode.SELECTION_COORDINATE"
              size="xs"
              variant="outline"
              :disabled="submitting"
              @click="adoptAllMatches"
            >
              <CheckIcon data-icon="inline-start" />
              采纳全部匹配建议
            </Button>
            <Button
              v-permission="PermissionCode.SELECTION_PUBLISH"
              size="sm"
              :disabled="submitting || !preview?.canPublish"
              @click="submitPublish"
            >
              <PlayIcon data-icon="inline-start" />
              批次统一发布
            </Button>
          </div>
        </div>
        <p class="mt-1 text-xs text-muted-foreground">
          规则：偏离匹配建议的指定必须走人工调剂三方确认；未调剂学生须经批准退出/排除；不允许无解释悬空。
        </p>

        <ul
          v-if="preview && preview.blockers.length > 0"
          class="mt-3 space-y-1 text-xs text-amber-700"
        >
          <li v-for="(b, i) in preview.blockers" :key="i">
            {{ b.realName }}（{{ b.studentNo }}）：{{ b.reason }}
          </li>
        </ul>
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="rounded-lg border bg-card p-4">
          <h2 class="mb-3 font-semibold">提出人工调剂</h2>
          <div class="flex flex-col gap-2">
            <Field>
              <FieldLabel>目标学生（参与双选学生）</FieldLabel>
              <Select v-model="proposal.batchStudentId">
                <SelectTrigger>
                  <SelectValue placeholder="选择学生" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="p in detail.participations.filter((p) => p.mode === 'BIDIRECTIONAL')"
                    :key="p.batchStudentId"
                    :value="p.batchStudentId"
                  >
                    {{ p.realName }}（{{ p.studentNo }}）
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>调剂目标课题</FieldLabel>
              <Select v-model="proposal.toTopicId">
                <SelectTrigger>
                  <SelectValue placeholder="选择已发布课题" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="t in topics" :key="t.id" :value="t.id">
                    {{ t.code }} · {{ t.title }}（{{ t.teacherName }}）
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>调剂原因</FieldLabel>
              <Input v-model="proposal.reason" placeholder="必填" />
            </Field>
            <Button
              size="sm"
              class="self-start"
              :disabled="
                submitting ||
                !proposal.batchStudentId ||
                !proposal.toTopicId ||
                !proposal.reason.trim()
              "
              @click="submitProposal"
            >
              提出调剂方案
            </Button>
          </div>
        </div>

        <div class="rounded-lg border bg-card p-4">
          <h2 class="mb-3 font-semibold">提出正式排除（未调剂学生结案）</h2>
          <div class="flex flex-col gap-2">
            <Select v-model="exitForm.batchStudentId">
              <SelectTrigger>
                <SelectValue placeholder="选择学生" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  v-for="p in detail.participations.filter((p) => p.mode === 'BIDIRECTIONAL')"
                  :key="p.batchStudentId"
                  :value="p.batchStudentId"
                >
                  {{ p.realName }}（{{ p.studentNo }}）
                </SelectItem>
              </SelectContent>
            </Select>
            <Input v-model="exitForm.reason" placeholder="排除原因（必填，写审计）" />
            <Button
              size="sm"
              variant="outline"
              class="self-start"
              :disabled="submitting || !exitForm.batchStudentId || !exitForm.reason.trim()"
              @click="submitExitProposal"
            >
              提交排除申请
            </Button>
          </div>
        </div>
      </div>

      <div class="rounded-lg border bg-card p-4">
        <h2 class="mb-3 font-semibold">调剂单列表（需学生 + 目标教师 + 管理员三方确认）</h2>
        <div class="divide-y rounded-md border">
          <div
            v-for="item in adjustments"
            :key="item.id"
            class="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
          >
            <div>
              <span class="font-medium">{{ item.studentName }}</span>
              <span class="mx-2 text-muted-foreground">→</span>
              <span>{{ item.topicCode }} · {{ item.topicTitle }}</span>
              <div class="mt-1 text-xs text-muted-foreground">
                学生：{{ item.studentConfirmedAt ? '已确认' : '未确认' }} · 教师：{{
                  item.teacherConfirmedAt ? '已确认' : '未确认'
                }}
                · 原因：{{ item.proposedReason }}
              </div>
            </div>
            <div class="flex items-center gap-2">
              <StatusBadge
                :label="ADJUSTMENT_STATUS_LABEL[item.status] ?? item.status"
                tone="info"
                size="sm"
              />
              <Button
                v-if="item.status === 'BOTH_CONFIRMED'"
                v-permission="PermissionCode.SELECTION_ADJUSTMENT_PROPOSE"
                size="xs"
                @click="adminDecide(item.id, 'CONFIRM')"
              >
                管理员最终确认
              </Button>
              <Button
                v-if="item.status === 'BOTH_CONFIRMED' || item.status === 'ADMIN_CONFIRMED'"
                v-permission="PermissionCode.SELECTION_ADJUSTMENT_PROPOSE"
                size="xs"
                variant="outline"
                @click="adminDecide(item.id, 'REJECT')"
              >
                驳回
              </Button>
            </div>
          </div>
          <div
            v-if="adjustments.length === 0"
            class="p-3 text-center text-xs text-muted-foreground"
          >
            暂无调剂单
          </div>
        </div>
      </div>

      <div class="rounded-lg border bg-card p-4">
        <h2 class="mb-3 font-semibold">退出/排除申请</h2>
        <div class="divide-y rounded-md border">
          <div
            v-for="item in exits"
            :key="item.id"
            class="flex items-center justify-between p-3 text-sm"
          >
            <div>{{ item.realName }}（{{ item.studentNo }}）：{{ item.reason }}</div>
            <div class="flex items-center gap-2">
              <StatusBadge
                :label="EXIT_STATUS_LABEL[item.status] ?? item.status"
                tone="warning"
                size="sm"
              />
              <template v-if="item.status === 'PENDING'">
                <Button
                  v-permission="PermissionCode.SELECTION_COORDINATE"
                  size="xs"
                  @click="confirmExit(item.id, 'APPROVE')"
                >
                  批准
                </Button>
                <Button
                  v-permission="PermissionCode.SELECTION_COORDINATE"
                  size="xs"
                  variant="outline"
                  @click="confirmExit(item.id, 'REJECT')"
                >
                  拒绝
                </Button>
              </template>
            </div>
          </div>
          <div v-if="exits.length === 0" class="p-3 text-center text-xs text-muted-foreground">
            暂无退出/排除申请
          </div>
        </div>
      </div>
    </div>
  </BasicPage>
</template>
