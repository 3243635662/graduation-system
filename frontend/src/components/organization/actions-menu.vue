<script setup lang="ts">
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { MoreHorizontalIcon } from '@lucide/vue'

/**
 * 组织节点操作菜单
 *
 * 树视图与表格视图共用，保证两处行为与文案不会漂移。
 * 组件只派发意图，具体选中、提交与刷新由页面负责。
 */
withDefaults(
  defineProps<{
    node: OrganizationFlatNode
    canCreateChild: boolean
    size?: 'icon-xs' | 'icon-sm'
    triggerClass?: string
  }>(),
  { size: 'icon-sm', triggerClass: '' },
)

const emit = defineEmits<{
  view: [node: OrganizationFlatNode]
  edit: [node: OrganizationFlatNode]
  create: [node: OrganizationFlatNode]
  toggleStatus: [node: OrganizationFlatNode]
}>()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" :size="size" :class="triggerClass" aria-label="节点操作">
        <MoreHorizontalIcon />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-40">
      <DropdownMenuItem @click="emit('view', node)">查看详情</DropdownMenuItem>
      <DropdownMenuItem @click="emit('edit', node)">编辑组织</DropdownMenuItem>
      <DropdownMenuItem :disabled="!canCreateChild" @click="emit('create', node)">
        新建下级
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem @click="emit('toggleStatus', node)">
        {{ node.status === 'ACTIVE' ? '停用组织' : '启用组织' }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
