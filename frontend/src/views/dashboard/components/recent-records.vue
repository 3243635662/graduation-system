<script setup lang="ts">
import StatusBadge from '@/components/status-badge.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { StatusTone } from '@/constants/rbac-labels'
import { formatDateTime } from '@/lib/format'
import type { DashboardAuditLogItem, DashboardImportJobItem } from '@/services/types/dashboard.type'

defineProps<{
  auditLogs: DashboardAuditLogItem[]
  importJobs: DashboardImportJobItem[]
}>()

const IMPORT_LABELS: Record<string, string> = {
  ORGANIZATION_UNIT: '组织架构',
  STUDENT_BATCH_ROSTER: '批次名单',
  STUDENT_ROSTER: '学生名单',
  PERSONNEL_ROSTER: '教职工名单',
  SUPERVISION_ASSIGNMENT: '指导关系',
  COUNSELOR_CLASS_ASSIGNMENT: '辅导员分配',
  ROLE_ASSIGNMENT: '角色授权',
}

const JOB_TONES: Record<string, StatusTone> = {
  SUCCEEDED: 'success',
  FAILED: 'danger',
  IMPORTING: 'info',
  VALIDATING: 'info',
  PREVIEWED: 'info',
  PENDING: 'neutral',
  CANCELLED: 'neutral',
}

function jobLabel(status: string): string {
  const labels: Record<string, string> = {
    PENDING: '待处理',
    VALIDATING: '校验中',
    PREVIEWED: '已预览',
    IMPORTING: '导入中',
    SUCCEEDED: '成功',
    FAILED: '失败',
    CANCELLED: '已取消',
  }

  return labels[status] ?? status
}
</script>

<template>
  <div class="grid gap-4 lg:grid-cols-2">
    <Card>
      <CardHeader>
        <CardTitle class="text-base">最近审计日志</CardTitle>
        <CardDescription>授权范围内最多 5 条关键操作</CardDescription>
      </CardHeader>
      <CardContent>
        <div v-if="auditLogs.length === 0" class="py-6 text-center text-sm text-muted-foreground">
          暂无可查看的审计记录
        </div>
        <ul v-else class="space-y-3">
          <li
            v-for="item in auditLogs"
            :key="item.id"
            class="flex items-start justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"
          >
            <div class="min-w-0 space-y-1">
              <p class="truncate text-sm font-medium">{{ item.action }}</p>
              <p class="truncate text-xs text-muted-foreground">
                {{ item.actorName }} · {{ item.targetType }} · {{ formatDateTime(item.createdAt) }}
              </p>
            </div>
            <StatusBadge
              :label="item.result === 'SUCCESS' ? '成功' : '失败'"
              :tone="item.result === 'SUCCESS' ? 'success' : 'danger'"
              size="sm"
            />
          </li>
        </ul>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle class="text-base">最近导入任务</CardTitle>
        <CardDescription>授权范围内最多 5 次导入</CardDescription>
      </CardHeader>
      <CardContent>
        <div v-if="importJobs.length === 0" class="py-6 text-center text-sm text-muted-foreground">
          暂无可查看的导入记录
        </div>
        <ul v-else class="space-y-3">
          <li
            v-for="item in importJobs"
            :key="item.id"
            class="flex items-start justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"
          >
            <div class="min-w-0 space-y-1">
              <p class="truncate text-sm font-medium">{{ item.fileName }}</p>
              <p class="truncate text-xs text-muted-foreground">
                {{ IMPORT_LABELS[item.type] ?? item.type }} · {{ item.insertedRows }}/{{
                  item.totalRows
                }}
                行已写入 · {{ formatDateTime(item.createdAt) }}
              </p>
            </div>
            <StatusBadge
              :label="jobLabel(item.status)"
              :tone="JOB_TONES[item.status] ?? 'neutral'"
              size="sm"
            />
          </li>
        </ul>
      </CardContent>
    </Card>
  </div>
</template>
