<script setup lang="ts">
import OrganizationStatusBadge from '@/components/organization/status-badge.vue'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { ORGANIZATION_TYPE_LABEL } from '@/constants/rbac-labels'
import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { Building2Icon, PlusIcon } from '@lucide/vue'
import { ref, watch } from 'vue'

/**
 * 组织节点详情与编辑面板
 *
 * 内部维护名称/排序草稿，节点变化时自动重置；
 * 校验与提交仍由页面负责，组件只派发原始表单值。
 */
const props = defineProps<{
  node: OrganizationFlatNode | null
  pathNodes: OrganizationFlatNode[]
  parentName: string
  submitting: boolean
  canCreateChild: boolean
}>()

const emit = defineEmits<{
  selectPath: [id: string]
  save: [payload: { name: string; sortOrder: string }]
  toggleStatus: [next: boolean]
  createChild: []
}>()

const editForm = ref({ name: '', sortOrder: '' })

watch(
  () => props.node,
  (node) => {
    editForm.value = {
      name: node?.name ?? '',
      sortOrder: node ? String(node.sortOrder) : '',
    }
  },
  { immediate: true },
)

function handleSave(): void {
  emit('save', { ...editForm.value })
}
</script>

<template>
  <Card class="h-fit">
    <CardHeader class="pb-3">
      <div class="flex items-start justify-between gap-2">
        <div>
          <CardTitle class="text-base">节点详情</CardTitle>
          <CardDescription class="mt-1">
            编码、类型与上级节点不可修改；名称与排序保存后立即生效。
          </CardDescription>
        </div>

        <Button
          v-if="node"
          variant="outline"
          size="sm"
          class="shrink-0"
          :disabled="!canCreateChild"
          @click="emit('createChild')"
        >
          <PlusIcon />
          新建下级
        </Button>
      </div>
    </CardHeader>

    <CardContent>
      <Empty v-if="!node" class="py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Building2Icon />
          </EmptyMedia>
          <EmptyTitle class="text-sm">请选择组织节点</EmptyTitle>
          <EmptyDescription class="text-xs">
            选择后可查看详情、修改名称与启用状态。
          </EmptyDescription>
        </EmptyHeader>
      </Empty>

      <div v-else class="flex flex-col gap-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="flex flex-wrap items-center gap-2 text-lg font-semibold">
              <span class="truncate">{{ node.name }}</span>
              <OrganizationStatusBadge :status="node.status" />
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ ORGANIZATION_TYPE_LABEL[node.type] }} · 编码
              <span class="font-mono">{{ node.code }}</span>
            </p>
          </div>

          <div class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground">启用</span>
            <Switch
              :model-value="node.status === 'ACTIVE'"
              :disabled="submitting"
              :aria-label="node.status === 'ACTIVE' ? '停用该组织' : '启用该组织'"
              @update:model-value="emit('toggleStatus', Boolean($event))"
            />
          </div>
        </div>

        <Separator />

        <div class="flex flex-col gap-1.5">
          <p class="text-xs font-medium text-muted-foreground">组织路径</p>
          <Breadcrumb>
            <BreadcrumbList class="text-xs">
              <template v-for="(pathNode, index) in pathNodes" :key="pathNode.id">
                <BreadcrumbItem>
                  <BreadcrumbPage v-if="index === pathNodes.length - 1">
                    {{ pathNode.name }}
                  </BreadcrumbPage>
                  <BreadcrumbLink
                    v-else
                    as="button"
                    type="button"
                    class="cursor-pointer"
                    @click="emit('selectPath', pathNode.id)"
                  >
                    {{ pathNode.name }}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator v-if="index < pathNodes.length - 1" />
              </template>
            </BreadcrumbList>
          </Breadcrumb>
        </div>

        <Separator />

        <FieldGroup class="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel for="org-name">名称</FieldLabel>
            <Input
              id="org-name"
              :model-value="editForm.name"
              @update:model-value="editForm.name = String($event)"
            />
          </Field>
          <Field>
            <FieldLabel for="org-sort">排序</FieldLabel>
            <Input
              id="org-sort"
              :model-value="editForm.sortOrder"
              inputmode="numeric"
              placeholder="0-9999"
              @update:model-value="editForm.sortOrder = String($event)"
            />
          </Field>
        </FieldGroup>

        <div class="flex flex-wrap items-center gap-2">
          <Button :disabled="submitting" @click="handleSave">保存修改</Button>
          <Button variant="outline" :disabled="!canCreateChild" @click="emit('createChild')">
            <PlusIcon />
            新建下级组织
          </Button>
        </div>

        <Separator />

        <dl class="grid grid-cols-3 gap-y-2 text-sm">
          <dt class="text-muted-foreground">节点类型</dt>
          <dd class="col-span-2">{{ ORGANIZATION_TYPE_LABEL[node.type] }}</dd>
          <dt class="text-muted-foreground">上级节点</dt>
          <dd class="col-span-2">{{ parentName }}</dd>
          <dt class="text-muted-foreground">直接下级</dt>
          <dd class="col-span-2">{{ node.childCount }} 个</dd>
          <dt class="text-muted-foreground">排序值</dt>
          <dd class="col-span-2">{{ node.sortOrder }}</dd>
          <dt class="text-muted-foreground">节点 ID</dt>
          <dd class="col-span-2 font-mono text-[11px] break-all text-muted-foreground">
            {{ node.id }}
          </dd>
        </dl>
      </div>
    </CardContent>
  </Card>
</template>
