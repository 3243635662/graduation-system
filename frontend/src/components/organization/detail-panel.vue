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
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ORGANIZATION_TYPE_LABEL } from '@/constants/rbac-labels'
import { formatGradeYear, type OrganizationFlatNode } from '@/lib/organization-tree'
import { Building2Icon, PlusIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'

/**
 * 组织节点详情与编辑面板
 *
 * 内部维护名称/排序/入学年份草稿，节点变化时自动重置；
 * 校验与提交仍由页面负责，组件只派发原始表单值。
 */
const props = defineProps<{
  node: OrganizationFlatNode | null
  pathNodes: OrganizationFlatNode[]
  parentName: string
  submitting: boolean
  loading?: boolean
  canCreateChild: boolean
}>()

const emit = defineEmits<{
  selectPath: [id: string]
  save: [payload: { name: string; sortOrder: string; gradeYear: string }]
  toggleStatus: [next: boolean]
  createChild: []
}>()

const editForm = ref({ name: '', sortOrder: '', gradeYear: '' })

/** 只有班级展示入学年份字段 */
const isClass = computed(() => props.node?.type === 'CLASS')

/** 详情区展示文案：非班级为「—」，班级未填写为「未设置」 */
const gradeYearText = computed(() => (props.node ? formatGradeYear(props.node) : '—'))

watch(
  () => props.node,
  (node) => {
    editForm.value = {
      name: node?.name ?? '',
      sortOrder: node ? String(node.sortOrder) : '',
      gradeYear: node?.type === 'CLASS' && node.gradeYear !== null ? String(node.gradeYear) : '',
    }
  },
  { immediate: true },
)

function handleSave(): void {
  emit('save', {
    name: editForm.value.name,
    sortOrder: editForm.value.sortOrder,
    gradeYear: isClass.value ? editForm.value.gradeYear : '',
  })
}
</script>

<template>
  <Card class="h-fit" :aria-busy="loading || undefined">
    <div
      v-if="loading"
      class="h-0.5 w-full animate-pulse bg-primary/70"
      role="status"
      aria-label="正在加载组织详情"
    />

    <CardHeader class="pb-3">
      <div class="flex items-start justify-between gap-2">
        <div>
          <CardTitle class="text-base">节点详情</CardTitle>
          <CardDescription class="mt-1">
            编码、类型与上级节点不可修改；名称、排序与班级入学年份保存后立即生效。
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
      <div v-if="loading" class="flex flex-col gap-5" aria-hidden="true">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1 space-y-2">
            <Skeleton class="h-5 w-40 max-w-full" />
            <Skeleton class="h-3.5 w-56 max-w-full" />
          </div>
          <Skeleton class="h-8 w-24 shrink-0" />
        </div>

        <Separator />

        <div class="space-y-2">
          <Skeleton class="h-3.5 w-14" />
          <Skeleton class="h-4 w-48 max-w-full" />
        </div>

        <Separator />

        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-2">
            <Skeleton class="h-3.5 w-10" />
            <Skeleton class="h-9 w-full" />
          </div>
          <div class="space-y-2">
            <Skeleton class="h-3.5 w-10" />
            <Skeleton class="h-9 w-full" />
          </div>
        </div>

        <div class="flex gap-2">
          <Skeleton class="h-9 w-20" />
          <Skeleton class="h-9 w-28" />
        </div>

        <Separator />

        <div class="grid grid-cols-3 gap-x-3 gap-y-3">
          <template v-for="index in 6" :key="index">
            <Skeleton class="h-3.5 w-14" />
            <Skeleton class="col-span-2 h-3.5 w-full" />
          </template>
        </div>
      </div>

      <Empty v-else-if="!node" class="py-10">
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

          <Field v-if="isClass">
            <FieldLabel for="org-grade-year">入学年份（届别）</FieldLabel>
            <Input
              id="org-grade-year"
              :model-value="editForm.gradeYear"
              inputmode="numeric"
              maxlength="4"
              placeholder="如 2023，留空表示未设置"
              @update:model-value="editForm.gradeYear = String($event)"
            />
            <p class="text-[11px] text-muted-foreground">
              2000-2100 的整数；清空并保存即可取消届别标记。
            </p>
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
          <template v-if="isClass">
            <dt class="text-muted-foreground">入学年份</dt>
            <dd class="col-span-2">{{ gradeYearText }}</dd>
          </template>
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
