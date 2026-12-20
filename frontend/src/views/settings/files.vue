<script setup lang="ts">
/**
 * 文件记录 /settings/files
 *
 * 管理端视图：查看所有文件对象，可下载“可用”状态的原始文件；
 * 仅持 system:file:delete 权限的学校管理员可删除。
 * 已结束导入任务引用的文件可删除并自动断开任务引用；进行中的任务仍会阻止删除。
 * 数据库记录保留为 DELETED，便于追溯。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Spinner } from '@/components/ui/spinner'
import { useListQuery } from '@/composables/use-list-query'
import { formatDateTime } from '@/lib/format'
import { deleteFileRecord, downloadFileRecord, listFileRecords } from '@/services/api/files.api'
import { useAuthStore } from '@/stores/auth'
import { PermissionCode, type FileRecordItem } from '@graduation/shared'
import {
  CircleCheckIcon,
  CircleXIcon,
  CloudIcon,
  DownloadIcon,
  HardDriveIcon,
  InfoIcon,
  RefreshCwIcon,
  Trash2Icon,
} from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'

const columns: DataTableColumn[] = [
  { key: 'originalName', title: '文件名', width: '24%' },
  { key: 'purpose', title: '用途', width: '16%' },
  { key: 'provider', title: '存储位置', width: '10%', align: 'center' },
  { key: 'status', title: '状态', width: '10%', align: 'center' },
  { key: 'sizeBytes', title: '大小', width: '9%', align: 'right' },
  { key: 'uploadedByName', title: '上传人', width: '10%' },
  { key: 'createdAt', title: '上传时间', width: '14%' },
  { key: 'actions', title: '操作', width: '10%', align: 'right' },
]

const PURPOSE_LABEL: Record<string, string> = {
  GENERAL_ATTACHMENT: '通用附件',
  ORGANIZATION_IMPORT_SOURCE: '组织导入源',
  STUDENT_BATCH_IMPORT_SOURCE: '批次名单源',
  THESIS_SUBMISSION: '论文终稿',
  OPENING_REPORT: '开题报告',
  TASK_DOCUMENT: '任务书',
  DEFENSE_MATERIAL: '答辩材料',
}

const STATUS_LABEL: Record<string, string> = {
  PENDING_UPLOAD: '待上传',
  UPLOADING: '上传中',
  VERIFYING: '校验中',
  AVAILABLE: '可用',
  FAILED: '失败',
  DELETING: '删除中',
  DELETE_FAILED: '删除失败',
  DELETED: '已删除',
}

const PROVIDER_LABEL: Record<string, string> = {
  LOCAL: '本地',
  QINIU_S3: '云端',
}

const { rows, total, page, pageSize, loading, refreshing, refresh, changePage, changePageSize } =
  useListQuery<FileRecordItem, Record<string, never>>({
    fetcher: (params) => listFileRecords(params),
    filters: () => ({}),
  })

const authStore = useAuthStore()
const deleteOpen = ref(false)
const deleteTarget = ref<FileRecordItem | null>(null)
const deleting = ref(false)
const downloadingId = ref<string | null>(null)

/** 根据当前登录用户权限决定删除按钮是否可用 */
const canDeleteRecords = computed(
  () => authStore.user?.permissions.includes(PermissionCode.SYSTEM_FILE_DELETE) ?? false,
)

function formatBytes(value: string): string {
  const bytes = Number(value)

  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`

  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}

function askDelete(row: FileRecordItem): void {
  deleteTarget.value = row
  deleteOpen.value = true
}

function deleteActionLabel(row: FileRecordItem): string {
  if (row.status === 'DELETED') return '文件已删除，无法重复删除'
  if (!canDeleteRecords.value) return '当前账号没有删除文件记录的权限'

  return '删除记录并清理物理文件'
}

function downloadActionLabel(row: FileRecordItem): string {
  if (row.status === 'DELETED') return '文件已删除，无法取回'
  if (row.status !== 'AVAILABLE') return '仅“可用”状态的文件可取回'

  return '取回原始文件'
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')

  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

async function handleDownload(row: FileRecordItem): Promise<void> {
  if (row.status !== 'AVAILABLE' || downloadingId.value !== null) return

  downloadingId.value = row.id

  try {
    const blob = await downloadFileRecord(row.id)

    triggerBlobDownload(blob, row.originalName)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '取回文件失败')
  } finally {
    downloadingId.value = null
  }
}

async function confirmDelete(): Promise<void> {
  if (!deleteTarget.value || deleting.value) return

  deleting.value = true
  try {
    await deleteFileRecord(deleteTarget.value.id)
    toast.success('文件记录已删除，物理对象已清理')
    deleteOpen.value = false
    deleteTarget.value = null
    await refresh()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除文件失败')
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <BasicPage
    title="文件记录"
    description="底层物理文件台账：查看并清理本地磁盘或七牛云上的持久化文件对象。"
  >
    <div class="flex flex-col gap-4">
      <Alert>
        <InfoIcon class="size-4" />
        <AlertDescription class="text-xs">
          本页仅统计<strong>已持久化保存到存储介质</strong>的物理文件（如论文、开题材料、批次名单源文件）。组织/教职工/学生花名册导入的校验明细与成功记录，请前往对应导入工作台的「导入记录」中查看。
        </AlertDescription>
      </Alert>

      <div class="flex items-center justify-between gap-3">
        <p class="text-sm text-muted-foreground">共 {{ total }} 条记录</p>
        <Button variant="outline" size="sm" :disabled="refreshing" @click="refresh">
          <RefreshCwIcon :class="{ 'animate-spin': refreshing }" />
          刷新
        </Button>
      </div>

      <DataTable
        :columns="columns"
        :rows="rows"
        :loading="loading"
        :error="''"
        :total="total"
        :page="page"
        :page-size="pageSize"
        empty-title="还没有文件记录"
        empty-description="上传文件后会在这里出现记录。"
        @update:page="changePage"
        @update:page-size="changePageSize"
      >
        <template #cell-originalName="{ row }">
          <div class="min-w-0">
            <p class="truncate font-medium">{{ row.originalName }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ row.id }}</p>
          </div>
        </template>

        <template #cell-purpose="{ row }">
          {{ PURPOSE_LABEL[row.purpose] ?? row.purpose }}
        </template>

        <template #cell-provider="{ row }">
          <Badge variant="outline" class="gap-1.5">
            <HardDriveIcon v-if="row.provider === 'LOCAL'" aria-hidden="true" />
            <CloudIcon v-else aria-hidden="true" />
            {{ PROVIDER_LABEL[row.provider] ?? row.provider }}
          </Badge>
        </template>

        <template #cell-status="{ row }">
          <Badge
            variant="outline"
            class="border-transparent font-medium"
            :class="{
              'file-status-available': row.status === 'AVAILABLE',
              'file-status-deleted': row.status === 'DELETED',
            }"
          >
            <CircleCheckIcon v-if="row.status === 'AVAILABLE'" aria-hidden="true" />
            <CircleXIcon v-else-if="row.status === 'DELETED'" aria-hidden="true" />
            {{ STATUS_LABEL[row.status] ?? row.status }}
          </Badge>
        </template>

        <template #cell-sizeBytes="{ row }">
          <span class="tabular-nums">{{ formatBytes(row.sizeBytes) }}</span>
        </template>

        <template #cell-createdAt="{ row }">
          <span class="text-xs text-muted-foreground">{{ formatDateTime(row.createdAt) }}</span>
        </template>

        <template #cell-actions="{ row }">
          <div class="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              class="disabled-action-button"
              :title="downloadActionLabel(row)"
              :aria-label="downloadActionLabel(row)"
              :disabled="row.status !== 'AVAILABLE' || downloadingId !== null"
              @click="handleDownload(row)"
            >
              <Spinner v-if="downloadingId === row.id" class="size-4" />
              <DownloadIcon v-else />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              class="disabled-action-button"
              :title="deleteActionLabel(row)"
              :aria-label="deleteActionLabel(row)"
              :disabled="!canDeleteRecords || row.status === 'DELETED'"
              @click="askDelete(row)"
            >
              <Trash2Icon />
            </Button>
          </div>
        </template>
      </DataTable>
    </div>

    <Dialog v-model:open="deleteOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>删除文件记录？</DialogTitle>
          <DialogDescription>
            将删除「{{
              deleteTarget?.originalName
            }}」的物理文件，数据库记录保留为已删除；已结束的导入任务会保留但不再关联该文件。仍被进行中导入任务引用时会拒绝删除。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" :disabled="deleting" @click="deleteOpen = false">取消</Button>
          <Button variant="destructive" :disabled="deleting" @click="confirmDelete">
            {{ deleting ? '删除中…' : '确认删除' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </BasicPage>
</template>
