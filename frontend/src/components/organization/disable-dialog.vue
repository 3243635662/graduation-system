<script setup lang="ts">
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { ORGANIZATION_TYPE_LABEL } from '@/constants/rbac-labels'
import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { computed } from 'vue'

/**
 * 组织停用确认
 *
 * 两步状态共用同一个弹窗：
 * 1. 确认阶段：展示对象名称与类型，说明停用会检查下级组织与在读学生；
 * 2. 被阻止阶段：后端返回 409 后展示具体原因，按钮退化为「知道了」。
 */
const props = defineProps<{
  node: OrganizationFlatNode | null
  submitting: boolean
  /** 后端 409 返回的具体阻止原因；为空表示尚未被阻止 */
  blockedReason: string
}>()

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{ confirm: [] }>()

const typeLabel = computed(() => (props.node ? ORGANIZATION_TYPE_LABEL[props.node.type] : ''))

const blocked = computed(() => props.blockedReason.trim() !== '')
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogContent>
      <AlertDialogHeader class="text-start">
        <AlertDialogTitle>
          {{ blocked ? '无法停用该组织' : `停用「${node?.name ?? ''}」？` }}
        </AlertDialogTitle>
        <AlertDialogDescription as-child>
          <p class="text-sm text-muted-foreground">
            类型：{{ typeLabel }}；停用后该节点及其后代的授权范围会立即失效。
            系统会先检查下级组织与在读学生，符合条件的班主任任职、辅导员分配与协管授权会被保留，不会自动撤销。
          </p>
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div v-if="blocked" class="rounded-md border border-destructive/30 bg-destructive/5 p-3">
        <p class="text-xs text-destructive">{{ blockedReason }}</p>
      </div>

      <AlertDialogFooter>
        <template v-if="blocked">
          <Button @click="open = false">知道了</Button>
        </template>
        <template v-else>
          <AlertDialogCancel :disabled="submitting">取消</AlertDialogCancel>
          <Button variant="destructive" :disabled="submitting" @click="emit('confirm')">
            确认停用
          </Button>
        </template>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
