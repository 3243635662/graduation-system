import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * 毕业批次页面的子视图切换
 *
 * 动态路由只支持菜单里的固定 path（/graduation-batches），不支持带参数路径，
 * 因此子视图一律通过 query 参数切换，保证地址可分享、可刷新：
 *   ?view=batches                      批次列表（默认）
 *   ?view=roster&batchId=<uuid>        批次学生名单
 *   ?view=import&batchId=<uuid>        导入向导
 *   ?view=result&jobId=<uuid>          导入结果详情
 */
export type GraduationBatchView = 'batches' | 'roster' | 'import' | 'result'

const VIEWS: readonly GraduationBatchView[] = ['batches', 'roster', 'import', 'result']

function readQueryValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]

  return ''
}

function normalizeView(value: unknown): GraduationBatchView {
  const raw = readQueryValue(value)

  return (VIEWS as readonly string[]).includes(raw) ? (raw as GraduationBatchView) : 'batches'
}

export function useBatchView() {
  const route = useRoute()
  const router = useRouter()

  const view = computed<GraduationBatchView>(() => normalizeView(route.query.view))
  const batchId = computed(() => readQueryValue(route.query.batchId))
  const jobId = computed(() => readQueryValue(route.query.jobId))

  /** 只保留当前子视图需要的参数，避免旧参数残留在地址栏 */
  function buildQuery(next: {
    view: GraduationBatchView
    batchId?: string
    jobId?: string
  }): Record<string, string> {
    const query: Record<string, string> = { view: next.view }

    if (next.batchId) query.batchId = next.batchId
    if (next.jobId) query.jobId = next.jobId

    return query
  }

  function navigate(next: { view: GraduationBatchView; batchId?: string; jobId?: string }): void {
    void router.push({ path: route.path, query: buildQuery(next) })
  }

  function goToBatches(): void {
    navigate({ view: 'batches' })
  }

  function goToRoster(id: string): void {
    navigate({ view: 'roster', batchId: id })
  }

  function goToImport(id: string): void {
    navigate({ view: 'import', batchId: id })
  }

  function goToResult(id: string, batchIdOfJob?: string): void {
    navigate({ view: 'result', jobId: id, batchId: batchIdOfJob })
  }

  return {
    view,
    batchId,
    jobId,
    goToBatches,
    goToRoster,
    goToImport,
    goToResult,
  }
}
