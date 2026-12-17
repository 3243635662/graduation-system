<script setup lang="ts">
/**
 * 班主任任职 /class-duties
 *
 * 提供任职列表、创建与撤销；教师/班级以 ID 录入，后续可再接入更友好的检索控件。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useListQuery } from '@/composables/use-list-query'
import { ASSIGNMENT_RECORD_STATUS_OPTIONS, ORGANIZATION_TYPE_LABEL } from '@/constants/rbac-labels'
import { formatDate, orPlaceholder } from '@/lib/format'
import {
  createTeacherClassDuty,
  listTeacherClassDuties,
  revokeTeacherClassDuty,
} from '@/services/api/class-affairs.api'
import type { TeacherClassDutyItem } from '@/services/types/class-affairs.type'
import type { AssignmentRecordStatus } from '@/services/types/rbac.type'
import { useAuthStore } from '@/stores/auth'
import { PermissionCode } from '@graduation/shared'
import { PlusIcon, RefreshCwIcon, Trash2Icon } from '@lucide/vue'
import { computed, reactive, ref } from 'vue'
import { toast } from 'vue-sonner'

const statusFilter = ref('EFFECTIVE')

const {
  rows,
  total,
  page,
  pageSize,
  loading,
  error,
  refresh,
  refreshing,
  search,
  changePage,
  changePageSize,
} = useListQuery<TeacherClassDutyItem, { status?: AssignmentRecordStatus }>({
  fetcher: (params) => listTeacherClassDuties(params),
  filters: () => ({ status: statusFilter.value as AssignmentRecordStatus }),
})

const columns: DataTableColumn[] = [
  { key: 'teacherName', title: '教师', width: '140px' },
  { key: 'teacherNo', title: '教师编号', width: '120px' },
  { key: 'className', title: '班级', width: '160px' },
  { key: 'classCode', title: '班级编码', width: '120px', hideOnMobile: true },
  { key: 'dutyType', title: '任职类型', width: '110px', hideOnMobile: true },
  { key: 'validFrom', title: '生效时间', width: '120px' },
  { key: 'validUntil', title: '失效时间', width: '120px', hideOnMobile: true },
  { key: 'isEffective', title: '状态', width: '100px' },
  { key: 'actions', title: '操作', width: '70px' },
]

const authStore = useAuthStore()
const canAssign = computed(
  () => authStore.user?.permissions.includes(PermissionCode.CLASS_DUTY_ASSIGN) ?? false,
)
const canRevoke = computed(
  () => authStore.user?.permissions.includes(PermissionCode.CLASS_DUTY_REVOKE) ?? false,
)

const createOpen = ref(false)
const creating = ref(false)
const createForm = reactive({ teacherId: '', classId: '', validFrom: '', validUntil: '' })
const revokeTarget = ref<TeacherClassDutyItem | null>(null)
const revokeOpen = ref(false)
const revoking = ref(false)

function openCreate(): void {
  createForm.teacherId = ''
  createForm.classId = ''
  createForm.validFrom = ''
  createForm.validUntil = ''
  createOpen.value = true
}

function toIsoOrUndefined(value: string): string | undefined {
  return value ? new Date(`${value}T00:00:00Z`).toISOString() : undefined
}

async function handleCreate(): Promise<void> {
  if (creating.value || !createForm.teacherId.trim() || !createForm.classId.trim()) return

  creating.value = true
  try {
    await createTeacherClassDuty({
      teacherId: createForm.teacherId.trim(),
      classId: createForm.classId.trim(),
      validFrom: toIsoOrUndefined(createForm.validFrom),
      validUntil: toIsoOrUndefined(createForm.validUntil) ?? null,
    })
    toast.success('班主任任职已创建')
    createOpen.value = false
    await refresh()
  } catch (caught) {
    toast.error(caught instanceof Error ? caught.message : '创建任职失败')
  } finally {
    creating.value = false
  }
}

function askRevoke(row: TeacherClassDutyItem): void {
  revokeTarget.value = row
  revokeOpen.value = true
}

async function handleRevoke(): Promise<void> {
  const target = revokeTarget.value
  if (!target || revoking.value) return

  revoking.value = true
  try {
    await revokeTeacherClassDuty(target.id)
    toast.success('班主任任职已撤销')
    await refresh()
  } catch (caught) {
    toast.error(caught instanceof Error ? caught.message : '撤销任职失败')
  } finally {
    revokeOpen.value = false
    revokeTarget.value = null
    revoking.value = false
  }
}

function handleStatusChange(value: unknown): void {
  statusFilter.value = String(value ?? 'EFFECTIVE')
  void search()
}
</script>

<template>
  <BasicPage title="班主任任职" description="查看班级班主任任职与历史，并创建或撤销班主任任职。">
    <template #actions>
      <Button v-if="canAssign" @click="openCreate">
        <PlusIcon />
        新增任职
      </Button>
      <Button variant="outline" :disabled="loading" @click="refresh">
        <RefreshCwIcon :class="refreshing && 'animate-spin'" />
        刷新
      </Button>
    </template>

    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-2">
        <Select :model-value="statusFilter" @update:model-value="handleStatusChange">
          <SelectTrigger class="w-[150px]" aria-label="记录状态">
            <SelectValue placeholder="当前有效" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="item in ASSIGNMENT_RECORD_STATUS_OPTIONS"
              :key="item.value"
              :value="item.value"
            >
              {{ item.label }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        :columns="columns"
        :rows="rows"
        :loading="loading"
        :error="error"
        :total="total"
        :page="page"
        :page-size="pageSize"
        empty-title="没有匹配的班主任任职"
        empty-description="调整状态筛选后重试。"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-teacherName="{ row }">
          <div class="flex flex-col">
            <span class="font-medium">{{ row.teacherName }}</span>
            <span class="text-[11px] text-muted-foreground">{{ row.teacherEmail }}</span>
          </div>
        </template>

        <template #cell-teacherNo="{ row }">
          <span class="font-mono text-xs">{{ row.teacherNo }}</span>
        </template>

        <template #cell-className="{ row }">
          <div class="flex flex-col">
            <span>{{ row.className }}</span>
            <span class="text-[11px] text-muted-foreground">
              {{ ORGANIZATION_TYPE_LABEL.CLASS }} · {{ orPlaceholder(row.classCode) }}
            </span>
          </div>
        </template>

        <template #cell-dutyType="{ row }">
          <span class="text-muted-foreground">{{ row.dutyType }}</span>
        </template>

        <template #cell-validFrom="{ row }">
          <span class="text-xs">{{ formatDate(row.validFrom) }}</span>
        </template>

        <template #cell-validUntil="{ row }">
          <span class="text-xs">{{ row.validUntil ? formatDate(row.validUntil) : '长期' }}</span>
        </template>

        <template #cell-isEffective="{ row }">
          <StatusBadge
            :label="row.revokedAt ? '已撤销' : row.isEffective ? '生效中' : '未生效'"
            :tone="row.revokedAt ? 'neutral' : row.isEffective ? 'success' : 'warning'"
          />
        </template>

        <template #cell-actions="{ row }">
          <Button
            v-if="canRevoke && !row.revokedAt"
            variant="ghost"
            size="icon-sm"
            :aria-label="`撤销 ${row.teacherName} 的班主任任职`"
            title="撤销任职"
            @click="askRevoke(row)"
          >
            <Trash2Icon class="size-4 text-muted-foreground hover:text-destructive" />
          </Button>
        </template>
      </DataTable>
    </div>

    <Dialog v-model:open="createOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新增班主任任职</DialogTitle>
          <DialogDescription>
            填写教师与班级的用户/组织 ID；生效区间留空表示即时生效、长期有效。
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-3">
          <div class="space-y-1.5">
            <Label for="duty-teacher">教师用户 ID</Label>
            <Input id="duty-teacher" v-model="createForm.teacherId" placeholder="UUID" />
          </div>
          <div class="space-y-1.5">
            <Label for="duty-class">班级组织 ID</Label>
            <Input id="duty-class" v-model="createForm.classId" placeholder="UUID" />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label for="duty-from">生效日期</Label>
              <Input id="duty-from" v-model="createForm.validFrom" type="date" />
            </div>
            <div class="space-y-1.5">
              <Label for="duty-until">失效日期</Label>
              <Input id="duty-until" v-model="createForm.validUntil" type="date" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" :disabled="creating" @click="createOpen = false">取消</Button>
          <Button :disabled="creating" @click="handleCreate">
            {{ creating ? '创建中…' : '确认创建' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <ConfirmDialog
      v-model:open="revokeOpen"
      destructive
      :is-loading="revoking"
      cancel-button-text="取消"
      confirm-button-text="撤销任职"
      @confirm="handleRevoke"
    >
      <template #title>撤销班主任任职</template>
      <template #description>
        <p>
          将撤销 {{ revokeTarget?.teacherName }} 在 {{ revokeTarget?.className }}
          的班主任任职，并重新计算其协管员资格。
        </p>
      </template>
    </ConfirmDialog>
  </BasicPage>
</template>
