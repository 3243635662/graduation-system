import {
  buildGradeYearOptions,
  collectClassGradeYears,
  filterOrganizationTree,
  flattenOrganizationTree,
  paginateRows,
  type OrganizationFlatNode,
  type OrganizationGradeYearFilter,
  type OrganizationStatusFilter,
  type OrganizationTypeFilter,
} from '@/lib/organization-tree'
import type { OrganizationNode } from '@/services/types/rbac.type'
import { computed, onUnmounted, ref, watch, type Ref } from 'vue'

/**
 * 组织架构的筛选与分页状态
 *
 * 只处理「已授权组织树」上的本地派生：搜索防抖、类型/状态/年级筛选、路径扁平化与分页。
 * 不发起请求，也不持有选中态，避免和详情编辑互相耦合。
 */
export function useOrganizationFilters(tree: Ref<OrganizationNode[]>) {
  const keywordInput = ref('')
  const keyword = ref('')
  const typeFilter = ref<OrganizationTypeFilter>('ALL')
  const statusFilter = ref<OrganizationStatusFilter>('ALL')
  const gradeYearFilter = ref<OrganizationGradeYearFilter>('ALL')

  /** 年级选项从当前账号可见的组织树派生，不额外请求 */
  const gradeYearOptions = computed(() => buildGradeYearOptions(collectClassGradeYears(tree.value)))

  const page = ref(1)
  const pageSize = ref(20)

  let keywordTimer: ReturnType<typeof setTimeout> | null = null

  watch(keywordInput, (value) => {
    if (keywordTimer) clearTimeout(keywordTimer)

    keywordTimer = setTimeout(() => {
      keyword.value = value.trim()
    }, 300)
  })

  onUnmounted(() => {
    if (keywordTimer) clearTimeout(keywordTimer)
  })

  /** 全量授权节点（不经筛选），用于按 ID 查详情与计算路径 */
  const allRows = computed<OrganizationFlatNode[]>(() => flattenOrganizationTree(tree.value))

  const filtered = computed(() =>
    filterOrganizationTree(tree.value, {
      keyword: keyword.value,
      type: typeFilter.value,
      status: statusFilter.value,
      gradeYear: gradeYearFilter.value,
    }),
  )

  /** 树视图渲染行：命中节点 + 必要祖先 */
  const treeRows = computed(() => filtered.value.rows)

  /** 过滤后的递归树，供树视图递归渲染 */
  const filteredTree = computed(() => filtered.value.tree)

  /** 命中筛选的节点 ID，用于区分「命中」与「仅上下文祖先」 */
  const matchedIds = computed(() => new Set(filtered.value.matchedRows.map((row) => row.id)))

  const matchedCount = computed(() => filtered.value.matchedRows.length)

  const hasActiveFilters = computed(
    () =>
      keyword.value !== '' ||
      typeFilter.value !== 'ALL' ||
      statusFilter.value !== 'ALL' ||
      gradeYearFilter.value !== 'ALL',
  )

  const pagination = computed(() =>
    paginateRows(filtered.value.matchedRows, page.value, pageSize.value),
  )

  const tableRows = computed(() => pagination.value.rows)

  watch([keyword, typeFilter, statusFilter, gradeYearFilter], () => {
    page.value = 1
  })

  function clearKeyword(): void {
    if (keywordTimer) clearTimeout(keywordTimer)

    keywordInput.value = ''
    keyword.value = ''
  }

  function handleTypeFilter(value: unknown): void {
    typeFilter.value = String(value ?? 'ALL') as OrganizationTypeFilter
  }

  function handleStatusFilter(value: unknown): void {
    statusFilter.value = String(value ?? 'ALL') as OrganizationStatusFilter
  }

  function handleGradeYearFilter(value: unknown): void {
    const raw = String(value ?? 'ALL')

    if (raw === 'ALL' || raw === 'UNSET') {
      gradeYearFilter.value = raw

      return
    }

    const year = Number(raw)

    gradeYearFilter.value = Number.isInteger(year) && year > 0 ? year : 'ALL'
  }

  function handlePageSize(next: number): void {
    pageSize.value = next
    page.value = 1
  }

  function resetFilters(): void {
    clearKeyword()
    typeFilter.value = 'ALL'
    statusFilter.value = 'ALL'
    gradeYearFilter.value = 'ALL'
    page.value = 1
  }

  return {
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
    matchedIds,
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
  }
}
