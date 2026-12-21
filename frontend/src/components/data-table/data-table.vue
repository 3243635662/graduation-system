<script setup lang="ts" generic="TRow extends object">
import { Checkbox } from '@/components/ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { InboxIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, onScopeDispose, ref, watch } from 'vue'

import DataTablePagination from './data-table-pagination.vue'
import type { DataTableCellSlotProps, DataTableColumn } from './types'

/**
 * 通用数据表格
 *
 * 约定：
 * - 列由 `columns` 描述，单元格默认渲染原始值；
 * - 需要自定义渲染时使用作用域插槽 `#cell-<key>`，拿到 `{ row, index, value }`；
 * - 分页、加载、空态、错误态内建，页面只负责取数与筛选。
 *
 * 不引入 tanstack/table 的原因：当前列表都是服务端分页 + 固定列，
 * 不需要排序、列宽拖拽与虚拟滚动，保持依赖与心智负担都更轻。
 */
const props = withDefaults(
  defineProps<{
    columns: DataTableColumn[]
    rows: readonly TRow[]
    loading?: boolean
    /** 总条数，用于分页展示 */
    total?: number
    page?: number
    pageSize?: number
    /** 加载失败信息，非空时展示错误态 */
    error?: string
    emptyTitle?: string
    emptyDescription?: string
    /** 整行可点击（打开详情抽屉） */
    clickable?: boolean
    /** 是否展示分页，默认在有数据时展示 */
    showPagination?: boolean
    skeletonRows?: number
    /** 透传给 table 的 class，例如 table-fixed 固定列宽 */
    tableClass?: string
    /** 透传给表头与单元格的 class，例如 px-3 加大列间距 */
    cellClass?: string
    /** 是否显示多选列 */
    selectable?: boolean
    /** 已选中的行 key（对应 row.id） */
    selectedKeys?: readonly (string | number)[]
    /** 某行是否允许勾选，默认全部可选 */
    isRowSelectable?: (row: TRow) => boolean
  }>(),
  {
    loading: false,
    total: 0,
    page: 1,
    pageSize: 10,
    error: '',
    emptyTitle: '暂无数据',
    emptyDescription: '',
    clickable: false,
    showPagination: true,
    skeletonRows: 5,
    tableClass: '',
    cellClass: '',
    selectable: false,
    selectedKeys: () => [],
  },
)

const emit = defineEmits<{
  'update:page': [page: number]
  'update:pageSize': [pageSize: number]
  'update:selectedKeys': [keys: (string | number)[]]
  'row-click': [row: TRow]
}>()

defineSlots<Record<string, (props: DataTableCellSlotProps<TRow>) => unknown>>()

/**
 * 首次加载时延迟显示骨架：本地接口常常十几毫秒返回，立刻显示会「一闪而过」。
 * 已成功加载过的表格保留当前内容，只显示轻量更新反馈。
 *
 * settling 表示正在等待结果但还没到骨架阈值：这段时间内既不显示骨架也不显示空态，
 * 避免首屏出现「空态 → 骨架 → 空态」的闪动。
 */
const SKELETON_DELAY_MS = 180

const showSkeleton = ref(false)
const settling = ref(props.loading)
const hasLoadedOnce = ref(props.rows.length > 0 || (!props.loading && !props.error))
const hasObservedLoading = ref(props.loading)
let skeletonTimer: ReturnType<typeof setTimeout> | undefined

watch(
  () => props.loading,
  (value) => {
    if (skeletonTimer !== undefined) {
      clearTimeout(skeletonTimer)
      skeletonTimer = undefined
    }

    if (value) {
      hasObservedLoading.value = true
      settling.value = true
      skeletonTimer = setTimeout(() => {
        showSkeleton.value = true
        skeletonTimer = undefined
      }, SKELETON_DELAY_MS)

      return
    }

    if (hasObservedLoading.value && !props.error) hasLoadedOnce.value = true
    showSkeleton.value = false
    settling.value = false
  },
  { immediate: true },
)

onScopeDispose(() => {
  if (skeletonTimer !== undefined) clearTimeout(skeletonTimer)
})

const paginationVisible = computed(() => props.showPagination && props.total > 0)
const refreshingRows = computed(() => props.loading && hasLoadedOnce.value)
const showInitialSkeleton = computed(() => showSkeleton.value && !hasLoadedOnce.value)

/**
 * 复制一份可变数组再交给 v-for
 *
 * props.rows 是 readonly TRow[]，直接遍历时 Vue 的类型推导会把泛型当成 Ref 解包，
 * 导致行类型与插槽签名不一致；复制成 TRow[] 可以规避该问题。
 */
const tableRows = computed<TRow[]>(() => [...props.rows])

function cellValue(row: TRow, key: string): unknown {
  return (row as Record<string, unknown>)[key]
}

function rowKeyOf(row: TRow, index: number): string | number {
  const id = (row as { id?: unknown }).id

  return typeof id === 'string' || typeof id === 'number' ? id : index
}

/** 多选列 */
const selectionSet = computed(() => new Set(props.selectedKeys))

function canSelectRow(row: TRow): boolean {
  return props.isRowSelectable ? props.isRowSelectable(row) : true
}

const selectableKeysOnPage = computed(() =>
  props.rows
    .map((row, index) => ({ row, key: rowKeyOf(row, index) }))
    .filter(({ row }) => canSelectRow(row))
    .map(({ key }) => key),
)

const allPageSelected = computed(
  () =>
    selectableKeysOnPage.value.length > 0 &&
    selectableKeysOnPage.value.every((key) => selectionSet.value.has(key)),
)

const somePageSelected = computed(() =>
  selectableKeysOnPage.value.some((key) => selectionSet.value.has(key)),
)

const headerChecked = computed<boolean | 'indeterminate'>(() => {
  if (allPageSelected.value) return true

  return somePageSelected.value ? 'indeterminate' : false
})

function toggleAllPage(checked: boolean): void {
  const next = new Set(props.selectedKeys)

  for (const key of selectableKeysOnPage.value) {
    if (checked) next.add(key)
    else next.delete(key)
  }

  emit('update:selectedKeys', [...next])
}

function toggleRow(row: TRow, index: number, checked: boolean): void {
  if (!canSelectRow(row)) return

  const key = rowKeyOf(row, index)
  const next = new Set(props.selectedKeys)

  if (checked) next.add(key)
  else next.delete(key)

  emit('update:selectedKeys', [...next])
}

function handleHeaderCheckbox(value: boolean | 'indeterminate'): void {
  toggleAllPage(value === true)
}

function handleRowCheckbox(row: TRow, index: number, value: boolean | 'indeterminate'): void {
  toggleRow(row, index, value === true)
}

/** 默认单元格渲染：空值统一显示破折号，布尔值转中文 */
function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'

  return String(value)
}

function alignClass(align: DataTableColumn['align']): string {
  if (align === 'center') return 'text-center'
  if (align === 'right') return 'text-right'

  return 'text-left'
}
</script>

<template>
  <div class="overflow-hidden rounded-lg border bg-card" :aria-busy="loading || undefined">
    <div
      v-if="refreshingRows"
      class="h-0.5 w-full bg-muted/50"
      role="status"
      aria-label="正在更新表格数据"
    >
      <div class="h-full w-full animate-pulse bg-primary/70" />
    </div>

    <div class="w-full overflow-x-auto">
      <Table :class="tableClass">
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead v-if="selectable" class="w-10 px-2 text-center" :class="cellClass">
              <Checkbox
                :model-value="headerChecked"
                :disabled="selectableKeysOnPage.length === 0"
                aria-label="全选当前页"
                @update:model-value="handleHeaderCheckbox"
              />
            </TableHead>
            <TableHead
              v-for="column in columns"
              :key="column.key"
              :style="column.width ? { width: column.width } : undefined"
              :class="
                cn(
                  'h-9 text-xs font-medium tracking-wide text-muted-foreground',
                  alignClass(column.align),
                  column.hideOnMobile && 'hidden md:table-cell',
                  cellClass,
                )
              "
            >
              {{ column.title }}
            </TableHead>
          </TableRow>
        </TableHeader>

        <TableBody>
          <template v-if="showInitialSkeleton">
            <TableRow
              v-for="index in skeletonRows"
              :key="`skeleton-${index}`"
              class="hover:bg-transparent"
            >
              <TableCell v-if="selectable" :class="cn('py-3 px-2', cellClass)">
                <Skeleton class="mx-auto size-4" />
              </TableCell>
              <TableCell
                v-for="column in columns"
                :key="column.key"
                :class="cn('py-3', column.hideOnMobile && 'hidden md:table-cell', cellClass)"
              >
                <Skeleton class="h-4 w-full max-w-[140px]" />
              </TableCell>
            </TableRow>
          </template>

          <TableRow v-else-if="error">
            <TableCell :colspan="columns.length + (selectable ? 1 : 0)" class="py-10">
              <div class="flex flex-col items-center justify-center gap-2 text-center">
                <TriangleAlertIcon class="size-8 text-destructive" />
                <p class="text-sm font-medium text-foreground">加载失败</p>
                <p class="max-w-md text-xs text-muted-foreground">{{ error }}</p>
              </div>
            </TableCell>
          </TableRow>

          <TableEmpty
            v-else-if="rows.length === 0 && (!settling || hasLoadedOnce)"
            :colspan="columns.length + (selectable ? 1 : 0)"
          >
            <Empty class="border-0 p-0 md:p-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <InboxIcon />
                </EmptyMedia>
                <EmptyTitle class="text-sm">{{ emptyTitle }}</EmptyTitle>
                <EmptyDescription v-if="emptyDescription" class="text-xs">
                  {{ emptyDescription }}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </TableEmpty>

          <template v-else>
            <TableRow
              v-for="(row, index) in tableRows"
              :key="rowKeyOf(row, index)"
              :class="clickable ? 'cursor-pointer transition-colors hover:bg-muted/50' : undefined"
              @click="clickable && emit('row-click', row)"
            >
              <TableCell
                v-if="selectable"
                :class="cn('py-3 px-2 text-center', cellClass)"
                @click.stop
              >
                <Checkbox
                  :model-value="selectionSet.has(rowKeyOf(row, index))"
                  :disabled="!canSelectRow(row)"
                  :aria-label="`选择第 ${index + 1} 行`"
                  @update:model-value="(value) => handleRowCheckbox(row, index, value)"
                />
              </TableCell>
              <TableCell
                v-for="column in columns"
                :key="column.key"
                :class="
                  cn(
                    'py-3 text-sm',
                    alignClass(column.align),
                    column.hideOnMobile && 'hidden md:table-cell',
                    cellClass,
                  )
                "
              >
                <slot
                  :name="`cell-${column.key}`"
                  :row="row"
                  :index="index"
                  :value="cellValue(row, column.key)"
                >
                  {{ formatValue(cellValue(row, column.key)) }}
                </slot>
              </TableCell>
            </TableRow>
          </template>
        </TableBody>
      </Table>
    </div>

    <DataTablePagination
      v-if="paginationVisible"
      :page="page"
      :page-size="pageSize"
      :total="total"
      @update:page="emit('update:page', $event)"
      @update:page-size="emit('update:pageSize', $event)"
    />
  </div>
</template>
