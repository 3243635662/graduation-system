import type { PaginatedData, PaginationQuery } from '@graduation/shared'
import { onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'

export interface UseListQueryOptions<TItem, TFilters extends object> {
  /** 列表接口封装：入参为分页 + 筛选条件，返回 { total, list } */
  fetcher: (params: TFilters & PaginationQuery) => Promise<PaginatedData<TItem>>
  /** 读取当前筛选条件；必须返回最新值（通常在调用方用 ref 组装） */
  filters: () => TFilters
  pageSize?: number
  /** 是否在组件挂载时自动加载，默认 true */
  immediate?: boolean
}

/**
 * 分页列表状态管理
 *
 * 负责 page / pageSize / loading / error 与竞态处理，
 * 页面只需要关心「筛选条件 + 渲染」，避免每个页面重复写同一套逻辑。
 *
 * 竞态处理：每次请求带自增序号，只有最后一次请求的结果会写回状态，
 * 快速切换页码时不会被旧响应覆盖。
 */
export function useListQuery<TItem, TFilters extends object>(
  options: UseListQueryOptions<TItem, TFilters>,
) {
  const page = ref(1)
  const pageSize = ref(options.pageSize ?? 10)
  const rows = shallowRef<TItem[]>([])
  const total = ref(0)
  const pageCount = ref(0)
  // 自动加载时首帧即为 loading：避免表格先渲染空态再切换成骨架屏
  const loading = ref(options.immediate !== false)
  const error = ref('')

  let requestSeq = 0

  /**
   * 手动刷新的可见反馈。
   *
   * 本地接口常常十几毫秒返回，刷新后数据与原来一样时用户会以为按钮没反应。
   * refreshing 至少保持 350ms，让刷新图标有明确的旋转反馈；它不影响请求本身。
   */
  const refreshing = ref(false)
  const REFRESH_FEEDBACK_MS = 350
  let refreshTimer: ReturnType<typeof setTimeout> | undefined

  async function refresh(): Promise<void> {
    if (refreshTimer !== undefined) {
      clearTimeout(refreshTimer)
      refreshTimer = undefined
    }

    refreshing.value = true
    const started = Date.now()

    try {
      await reload()
    } finally {
      const remaining = Math.max(0, REFRESH_FEEDBACK_MS - (Date.now() - started))

      refreshTimer = setTimeout(() => {
        refreshing.value = false
        refreshTimer = undefined
      }, remaining)
    }
  }

  onScopeDispose(() => {
    if (refreshTimer !== undefined) clearTimeout(refreshTimer)
  })

  async function reload(): Promise<void> {
    const seq = ++requestSeq

    loading.value = true
    error.value = ''

    try {
      const result = await options.fetcher({
        ...options.filters(),
        page: page.value,
        pageSize: pageSize.value,
      })

      if (seq !== requestSeq) return

      rows.value = result.list
      total.value = result.total
      pageCount.value =
        result.pageCount > 0 ? result.pageCount : Math.ceil(result.total / pageSize.value)

      // 删除最后一页的最后一条后，回退到上一页
      if (result.list.length === 0 && result.total > 0 && page.value > 1) {
        page.value = Math.max(1, pageCount.value)

        return
      }
    } catch (rawError) {
      if (seq !== requestSeq) return

      rows.value = []
      total.value = 0
      pageCount.value = 0
      error.value = rawError instanceof Error ? rawError.message : '加载失败，请稍后重试'
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }

  /** 条件变化后从第一页重新查询 */
  async function search(): Promise<void> {
    if (page.value !== 1) {
      page.value = 1

      return
    }

    await reload()
  }

  function changePage(next: number): void {
    const maxPage = Math.max(1, pageCount.value || Math.ceil(total.value / pageSize.value))
    const target = Math.min(Math.max(1, next), maxPage)

    if (target === page.value) return

    page.value = target
  }

  function changePageSize(next: number): void {
    if (next === pageSize.value) return

    pageSize.value = next
    page.value = 1
  }

  watch([page, pageSize], () => {
    void reload()
  })

  if (options.immediate !== false) {
    onMounted(() => {
      void reload()
    })
  }

  return {
    page,
    pageSize,
    rows,
    total,
    pageCount,
    loading,
    refreshing,
    error,
    reload,
    refresh,
    search,
    changePage,
    changePageSize,
  }
}
