<script setup lang="ts">
/**
 * 组织架构 /organizations
 *
 * 单页组织管理工作台：
 * - 数据源只有一次 GET /organizations/tree（后端已按当前用户数据范围裁剪）；
 * - 搜索、类型/状态筛选、路径计算与分页全部在已授权数据上本地完成；
 * - 树视图与表格视图共用同一详情面板，避免重复维护编辑逻辑；
 * - 只允许修改名称、排序与启用状态（编码、类型、父节点不可变，与后端一致）；
 * - 新建节点只能挂在选中节点下，类型由父级自动决定。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import HighlightText from '@/components/highlight-text.vue'
import OrganizationActionsMenu from '@/components/organization/actions-menu.vue'
import OrganizationCreateDialog from '@/components/organization/create-dialog.vue'
import OrganizationDetailPanel from '@/components/organization/detail-panel.vue'
import OrganizationDisableDialog from '@/components/organization/disable-dialog.vue'
import OrganizationStatusBadge from '@/components/organization/status-badge.vue'
import OrganizationTreeNode from '@/components/organization/tree-node.vue'
import OrganizationTypeBadge from '@/components/organization/type-badge.vue'
import RefreshButton from '@/components/refresh-button.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useOrganizationFilters } from '@/composables/use-organization-filters'
import { useOrganizationOptions } from '@/composables/use-organization-options'
import { useOrganizationSelection } from '@/composables/use-organization-selection'
import { useOrganizationTreeExpansion } from '@/composables/use-organization-tree-expansion'
import { useSubmitAction } from '@/composables/use-submit-action'
import { formatDisableBlockedReason, formatDisableWarnings } from '@/lib/organization-disable'
import { formatGradeYear, type OrganizationFlatNode } from '@/lib/organization-tree'
import { createOrganization, updateOrganization } from '@/services/api/organizations.api'
import type { OrganizationDisableWarning, OrganizationType } from '@/services/types/rbac.type'
import { useAuthStore } from '@/stores/auth'
import { firstIssueMessage, organizationUpdateSchema, toYearOrNull } from '@/validators/rbac.schema'
import {
  Building2Icon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  PlusIcon,
  SearchIcon,
  UploadIcon,
  XIcon,
} from '@lucide/vue'
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import ImportWorkbench from '../_shared/import-workbench.vue'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const canImportOrganization = computed(
  () => authStore.user?.permissions.includes('organization:unit:create') ?? false,
)
const isImportView = computed(() => route.query.view === 'import')

function openImportView(): void {
  void router.push({ query: { ...route.query, view: 'import' } })
}

function exitImportView(): void {
  const nextQuery = { ...route.query }
  delete nextQuery.view
  void router.push({ query: nextQuery })
}

const { tree, loading, refreshing, error, reload, refresh } = useOrganizationOptions()
const treeLoading = computed(() => loading.value || refreshing.value)
const { submitting, submit } = useSubmitAction()

/** 保持树节点加载反馈即时可见，避免首屏留白。 */
const treeSkeletonRows = [
  { depth: 0, hasChildren: true, nameWidth: 'w-24', codeWidth: 'w-16', badge: true },
  { depth: 1, hasChildren: true, nameWidth: 'w-28', codeWidth: 'w-20', badge: true },
  { depth: 2, hasChildren: true, nameWidth: 'w-20', codeWidth: 'w-24', badge: true },
  { depth: 3, hasChildren: false, nameWidth: 'w-24', codeWidth: 'w-16', badge: false },
  { depth: 3, hasChildren: false, nameWidth: 'w-20', codeWidth: 'w-20', badge: false },
  { depth: 2, hasChildren: true, nameWidth: 'w-28', codeWidth: 'w-16', badge: true },
  { depth: 1, hasChildren: true, nameWidth: 'w-24', codeWidth: 'w-24', badge: true },
]
type ViewMode = 'tree' | 'table'

const viewMode = ref<ViewMode>('tree')

const {
  keywordInput,
  keyword,
  typeFilter,
  statusFilter,
  gradeYearFilter,
  gradeYearOptions,
  page,
  pageSize,
  allRows,
  treeRows,
  filteredTree,
  matchedCount,
  hasActiveFilters,
  pagination,
  tableRows,
  clearKeyword,
  handleTypeFilter,
  handleStatusFilter,
  handleGradeYearFilter,
  handlePageSize,
  resetFilters,
} = useOrganizationFilters(tree)

const columns: DataTableColumn[] = [
  { key: 'name', title: '名称', width: '200px' },
  { key: 'code', title: '编码', width: '140px' },
  { key: 'type', title: '类型', width: '90px' },
  { key: 'gradeYear', title: '入学年份', width: '100px' },
  { key: 'path', title: '组织路径', width: '260px', hideOnMobile: true },
  { key: 'status', title: '状态', width: '90px' },
  { key: 'actions', title: '操作', width: '64px', align: 'right' },
]

function handleViewMode(value: unknown): void {
  if (value === 'tree' || value === 'table') {
    viewMode.value = value
  }
}

// ——————————————————————————————————————————————
// 选中与详情
// ——————————————————————————————————————————————

const { selectedId, selectedNode, selectedPathNodes, parentName, selectNode } =
  useOrganizationSelection(allRows, treeRows)

const { collapsedIds, hasCollapsed, toggleExpand, expandAll, collapseAll } =
  useOrganizationTreeExpansion(treeRows, hasActiveFilters)

/**
 * 树递归渲染共享状态
 *
 * reactive 会自动解包 ref/computed，因此这里传的是值；
 * 同一对象引用逐层传递给子节点，避免每个节点重复注入依赖。
 */
const treeState = reactive({
  selectedId,
  keyword,
  collapsedIds,
  forceExpand: hasActiveFilters,
  selectNode,
  viewNode: handleView,
  editNode,
  createChild: createChildOf,
  toggleStatus: handleToggleStatus,
  toggleExpand,
})

// ——————————————————————————————————————————————
// 编辑名称与排序
// ——————————————————————————————————————————————

async function submitEdit(payload: {
  name: string
  sortOrder: string
  gradeYear: string
}): Promise<void> {
  const node = selectedNode.value

  if (!node) return

  const parsed = organizationUpdateSchema.safeParse(payload)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      updateOrganization(node.id, {
        name: parsed.data.name,
        ...(parsed.data.sortOrder === '' ? {} : { sortOrder: Number(parsed.data.sortOrder) }),
        // 只有班级提交该字段；空串表示清空（null），非班级根本不传
        ...(node.type === 'CLASS' ? { gradeYear: toYearOrNull(parsed.data.gradeYear) } : {}),
      }),
    {
      success: '组织节点已更新',
      onSuccess: () => reload(),
    },
  )
}

// ——————————————————————————————————————————————
// 启用 / 停用
// ——————————————————————————————————————————————

/** 停用确认弹窗状态：blockedReason 非空时展示后端 409 的具体原因 */
const disableOpen = ref(false)
const disableTarget = ref<OrganizationFlatNode | null>(null)
const disableBlockedReason = ref('')

async function enableNode(node: OrganizationFlatNode): Promise<void> {
  await submit(() => updateOrganization(node.id, { status: 'ACTIVE' }), {
    success: '已启用该节点',
    onSuccess: () => reload(),
  })
}

function requestDisable(node: OrganizationFlatNode): void {
  disableTarget.value = node
  disableBlockedReason.value = ''
  disableOpen.value = true
}

async function confirmDisable(): Promise<void> {
  const node = disableTarget.value

  if (!node) return

  let warnings: OrganizationDisableWarning[] = []

  const done = await submit(
    async () => {
      const updated = await updateOrganization(node.id, { status: 'DISABLED' })

      warnings = updated.warnings ?? []

      return updated
    },
    {
      success: `已停用「${node.name}」`,
      onSuccess: () => reload(),
      // 409 的具体原因放进弹窗，避免只留一个转瞬即逝的 toast
      onError: (submitError) => {
        disableBlockedReason.value = formatDisableBlockedReason(submitError)
      },
    },
  )

  if (!done) return

  disableOpen.value = false

  // 停用不会撤销任何任职与授权，必须把保留的数量明确告知管理员
  for (const message of formatDisableWarnings(warnings)) {
    toast.warning(message)
  }
}

function handleToggleStatus(node: OrganizationFlatNode): void {
  if (node.status === 'ACTIVE') {
    requestDisable(node)

    return
  }

  void enableNode(node)
}

function toggleSelectedStatus(next: boolean): void {
  const node = selectedNode.value

  if (!node) return

  if (next) {
    void enableNode(node)

    return
  }

  requestDisable(node)
}

// ——————————————————————————————————————————————
// 新建下级
// ——————————————————————————————————————————————

type CreatableType = 'DEPARTMENT' | 'MAJOR' | 'CLASS'

const createOpen = ref(false)
const createType = ref<CreatableType>('DEPARTMENT')

/** 父节点类型 → 允许创建的下级类型 */
const CHILD_TYPE: Record<OrganizationType, CreatableType[]> = {
  SCHOOL: ['DEPARTMENT'],
  DEPARTMENT: ['MAJOR'],
  MAJOR: ['CLASS'],
  CLASS: [],
}

const childTypes = computed(() => (selectedNode.value ? CHILD_TYPE[selectedNode.value.type] : []))

const canCreateChild = computed(() => childTypes.value.length > 0)

function canCreateChildOf(node: OrganizationFlatNode): boolean {
  return CHILD_TYPE[node.type].length > 0
}

function openCreate(): void {
  const firstType = childTypes.value[0]

  if (!firstType) return

  createType.value = firstType
  createOpen.value = true
}

function handleTopCreate(): void {
  if (!selectedNode.value) {
    toast.info('请先在组织树或表格中选择上级节点')

    return
  }

  if (!canCreateChild.value) {
    toast.info('班级节点不能创建下级组织')

    return
  }

  openCreate()
}

function createChildOf(node: OrganizationFlatNode): void {
  if (!canCreateChildOf(node)) return

  selectNode(node.id)
  openCreate()
}

async function submitCreate(payload: {
  name: string
  code: string
  type: CreatableType
  sortOrder: string
  gradeYear: string
}): Promise<void> {
  const parent = selectedNode.value

  if (!parent) return

  let createdId = ''

  await submit(
    async () => {
      const created = await createOrganization({
        name: payload.name,
        code: payload.code,
        type: payload.type,
        parentId: parent.id,
        ...(payload.sortOrder === '' ? {} : { sortOrder: Number(payload.sortOrder) }),
        ...(payload.type === 'CLASS' ? { gradeYear: toYearOrNull(payload.gradeYear) } : {}),
      })

      createdId = created.id

      return created
    },
    {
      success: '组织节点已创建',
      onSuccess: async () => {
        createOpen.value = false
        await reload()

        if (createdId) selectNode(createdId)
      },
    },
  )
}

// ——————————————————————————————————————————————
// 行操作
// ——————————————————————————————————————————————

function handleRowClick(row: OrganizationFlatNode): void {
  selectNode(row.id)
}

function editNode(node: OrganizationFlatNode): void {
  selectNode(node.id)
}

function handleView(node: OrganizationFlatNode): void {
  selectNode(node.id)
}
</script>

<template>
  <ImportWorkbench
    v-if="isImportView"
    type="ORGANIZATION_UNIT"
    @back="exitImportView"
    @completed="reload"
  />

  <BasicPage
    v-else
    title="组织架构"
    description="统一维护学校、院系、专业与班级；搜索与筛选仅作用于当前账号可见的节点。"
  >
    <template #actions>
      <RefreshButton :disabled="loading" :loading="refreshing" @click="refresh" />
      <Button
        v-if="canImportOrganization"
        variant="outline"
        :disabled="loading"
        @click="openImportView"
      >
        <UploadIcon />
        批量导入
      </Button>
      <Button :disabled="!canCreateChild" @click="handleTopCreate">
        <PlusIcon />
        新建组织
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <!-- 工具栏 -->
      <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div class="relative flex-1 sm:max-w-xs">
            <SearchIcon
              class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              :model-value="keywordInput"
              class="pr-8 pl-9"
              placeholder="搜索组织名称或编码"
              aria-label="搜索组织名称或编码"
              @update:model-value="keywordInput = String($event)"
            />
            <button
              v-if="keywordInput"
              type="button"
              class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
              aria-label="清空搜索"
              @click="clearKeyword"
            >
              <XIcon class="size-3.5" />
            </button>
          </div>

          <Select :model-value="typeFilter" @update:model-value="handleTypeFilter">
            <SelectTrigger class="w-full sm:w-[132px]" aria-label="组织类型">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部类型</SelectItem>
              <SelectItem value="DEPARTMENT">院系</SelectItem>
              <SelectItem value="MAJOR">专业</SelectItem>
              <SelectItem value="CLASS">班级</SelectItem>
            </SelectContent>
          </Select>

          <Select :model-value="statusFilter" @update:model-value="handleStatusFilter">
            <SelectTrigger class="w-full sm:w-[132px]" aria-label="组织状态">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部状态</SelectItem>
              <SelectItem value="ACTIVE">启用</SelectItem>
              <SelectItem value="DISABLED">停用</SelectItem>
            </SelectContent>
          </Select>

          <Select
            :model-value="String(gradeYearFilter)"
            @update:model-value="handleGradeYearFilter"
          >
            <SelectTrigger class="w-full sm:w-[148px]" aria-label="班级入学年份">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部年份</SelectItem>
              <SelectItem value="UNSET">未设置</SelectItem>
              <SelectItem v-for="year in gradeYearOptions" :key="year" :value="String(year)">
                {{ year }}
              </SelectItem>
            </SelectContent>
          </Select>

          <Button v-if="hasActiveFilters" variant="ghost" size="sm" @click="resetFilters">
            重置
          </Button>
        </div>

        <div class="flex items-center gap-3">
          <span class="hidden text-xs text-muted-foreground sm:inline">
            {{ matchedCount }} 个匹配节点
          </span>
          <ToggleGroup
            type="single"
            :model-value="viewMode"
            size="sm"
            variant="outline"
            @update:model-value="handleViewMode"
          >
            <ToggleGroupItem value="tree">树视图</ToggleGroupItem>
            <ToggleGroupItem value="table">表格视图</ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>

      <!-- 内容区：树/表格 + 详情 -->
      <div
        class="grid gap-4"
        :class="
          viewMode === 'tree'
            ? 'lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]'
            : 'xl:grid-cols-[minmax(0,1fr)_380px]'
        "
      >
        <!-- 树视图 -->
        <Card
          v-if="viewMode === 'tree'"
          class="flex h-fit min-h-0 flex-col lg:max-h-[calc(100vh-11rem)]"
        >
          <CardHeader class="shrink-0 pb-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <CardTitle class="text-base">组织架构</CardTitle>
                <CardDescription class="mt-1">仅展示当前账号有权限查看的节点。</CardDescription>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <Badge variant="secondary" class="font-normal">
                  {{ treeRows.length }} 个节点
                </Badge>
                <Button
                  v-if="treeRows.length > 0"
                  variant="ghost"
                  size="icon-xs"
                  :title="hasCollapsed ? '全部展开' : '全部收起'"
                  :aria-label="hasCollapsed ? '全部展开' : '全部收起'"
                  @click="hasCollapsed ? expandAll() : collapseAll()"
                >
                  <ChevronsUpDownIcon v-if="hasCollapsed" />
                  <ChevronsDownUpIcon v-else />
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent class="min-h-0 flex-1 p-0">
            <ul
              v-if="treeLoading"
              class="flex flex-col px-4 pb-3"
              role="status"
              aria-label="正在加载组织架构"
              aria-busy="true"
            >
              <li
                v-for="(row, index) in treeSkeletonRows"
                :key="index"
                class="flex min-h-10 items-center gap-2 pr-2"
                :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
              >
                <Skeleton v-if="row.hasChildren" class="size-5 shrink-0 rounded" />
                <span v-else class="size-5 shrink-0" aria-hidden="true" />
                <Skeleton class="size-5 shrink-0 rounded-sm" />
                <div class="min-w-0 flex-1 space-y-1.5 py-1">
                  <div class="flex items-center gap-1.5">
                    <Skeleton class="h-3.5" :class="row.nameWidth" />
                    <Skeleton v-if="row.badge" class="h-4 w-8 rounded-full" />
                  </div>
                  <Skeleton class="h-2.5" :class="row.codeWidth" />
                </div>
                <Skeleton class="size-5 shrink-0 rounded" />
              </li>
            </ul>

            <p v-else-if="error" class="px-4 pb-4 text-xs text-destructive">{{ error }}</p>

            <Empty v-else-if="treeRows.length === 0" class="px-4 py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Building2Icon />
                </EmptyMedia>
                <EmptyTitle class="text-sm">
                  {{ hasActiveFilters ? '没有匹配的组织节点' : '没有可查看的组织节点' }}
                </EmptyTitle>
                <EmptyDescription class="text-xs">
                  {{
                    hasActiveFilters
                      ? '调整搜索或筛选条件后重试。'
                      : '请联系管理员确认当前账号的组织授权范围。'
                  }}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>

            <ScrollArea v-else class="h-[calc(100vh-21rem)]">
              <ul class="pb-2">
                <OrganizationTreeNode
                  v-for="item in filteredTree"
                  :key="item.node.id"
                  :item="item"
                  :depth="0"
                  :state="treeState"
                />
              </ul>
            </ScrollArea>
          </CardContent>
        </Card>

        <!-- 表格视图 -->
        <div v-else class="min-h-0 lg:max-h-[calc(100vh-11rem)] lg:overflow-y-auto">
          <DataTable
            :columns="columns"
            :rows="tableRows"
            :loading="loading"
            :error="error"
            :total="pagination.total"
            :page="pagination.page"
            :page-size="pageSize"
            clickable
            empty-title="没有匹配的组织节点"
            :empty-description="
              hasActiveFilters ? '调整搜索或筛选条件后重试。' : '当前账号没有可查看的组织节点。'
            "
            @update:page="page = $event"
            @update:page-size="handlePageSize"
            @row-click="handleRowClick"
          >
            <template #cell-name="{ row }">
              <HighlightText :text="row.name" :keyword="keyword" class="font-medium" />
            </template>

            <template #cell-code="{ row }">
              <HighlightText :text="row.code" :keyword="keyword" class="font-mono text-xs" />
            </template>

            <template #cell-type="{ row }">
              <OrganizationTypeBadge :type="row.type" />
            </template>

            <template #cell-gradeYear="{ row }">
              <span
                class="tabular-nums"
                :class="
                  row.type === 'CLASS' && row.gradeYear !== null ? '' : 'text-muted-foreground'
                "
              >
                {{ formatGradeYear(row) }}
              </span>
            </template>

            <template #cell-path="{ row }">
              <span class="text-xs text-muted-foreground">{{ row.path }}</span>
            </template>

            <template #cell-status="{ row }">
              <OrganizationStatusBadge :status="row.status" />
            </template>

            <template #cell-actions="{ row }">
              <div class="flex justify-end" @click.stop>
                <OrganizationActionsMenu
                  :node="row"
                  :can-create-child="canCreateChildOf(row)"
                  @view="handleView"
                  @edit="editNode"
                  @create="createChildOf"
                  @toggle-status="handleToggleStatus"
                />
              </div>
            </template>
          </DataTable>
        </div>

        <!-- 详情 / 编辑 -->
        <OrganizationDetailPanel
          :class="
            viewMode === 'tree'
              ? 'lg:sticky lg:top-4 lg:max-h-[calc(100vh-11rem)] lg:self-start lg:overflow-y-auto'
              : 'xl:sticky xl:top-4 xl:max-h-[calc(100vh-11rem)] xl:self-start xl:overflow-y-auto'
          "
          :node="selectedNode"
          :path-nodes="selectedPathNodes"
          :parent-name="parentName"
          :submitting="submitting"
          :loading="treeLoading"
          :can-create-child="canCreateChild"
          @select-path="selectNode"
          @save="submitEdit"
          @toggle-status="toggleSelectedStatus"
          @create-child="handleTopCreate"
        />
      </div>
    </div>

    <!-- 新建下级 -->
    <OrganizationCreateDialog
      v-model:open="createOpen"
      :parent="selectedNode"
      :type="createType"
      :submitting="submitting"
      @submit="submitCreate"
    />

    <!-- 停用确认 / 阻止原因 -->
    <OrganizationDisableDialog
      v-model:open="disableOpen"
      :node="disableTarget"
      :submitting="submitting"
      :blocked-reason="disableBlockedReason"
      @confirm="confirmDisable"
    />
  </BasicPage>
</template>
