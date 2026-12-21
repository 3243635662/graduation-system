import { getOrganizationTree } from '@/services/api/organizations.api'
import type { OrganizationNode, OrganizationType } from '@/services/types/rbac.type'
import { computed, onMounted, onScopeDispose, ref, shallowRef } from 'vue'

/** 扁平化后的组织节点，便于放进下拉框 */
export interface OrganizationOption {
  id: string
  name: string
  type: OrganizationType
  status: OrganizationNode['status']
  gradeYear: number | null
  /** 从根到当前节点的完整名称，用于区分同名节点 */
  path: string
  depth: number
  /** 从根到父节点的路径，用于按学院 / 专业组织班级入口 */
  ancestors: Array<Pick<OrganizationNode, 'id' | 'name' | 'type'>>
}

/** 可作为「工作人员正式组织归属」的节点类型（班级不行） */
const STAFF_ORGANIZATION_TYPES: OrganizationType[] = ['SCHOOL', 'DEPARTMENT', 'MAJOR']

function flatten(
  nodes: OrganizationNode[],
  parentPath = '',
  depth = 0,
  ancestors: OrganizationOption['ancestors'] = [],
): OrganizationOption[] {
  return nodes.flatMap((node) => {
    const path = parentPath ? `${parentPath} / ${node.name}` : node.name
    const descendants = [...ancestors, { id: node.id, name: node.name, type: node.type }]

    return [
      {
        id: node.id,
        name: node.name,
        type: node.type,
        status: node.status,
        gradeYear: node.gradeYear ?? null,
        path,
        depth,
        ancestors,
      },
      ...flatten(node.children ?? [], path, depth + 1, descendants),
    ]
  })
}

/**
 * 组织树选项
 *
 * 多个页面需要「班级 / 院系」下拉，统一在这里加载与扁平化。
 * `tree` 保留停用节点供管理页展示与恢复，`options` 只含启用节点用于业务选择。
 */
export function useOrganizationOptions() {
  const tree = shallowRef<OrganizationNode[]>([])
  // 挂载后必然加载，首帧直接标记 loading，避免先渲染空态
  const loading = ref(true)
  const error = ref('')

  async function load(): Promise<void> {
    loading.value = true
    error.value = ''

    try {
      tree.value = await getOrganizationTree(true)
    } catch (rawError) {
      tree.value = []
      error.value = rawError instanceof Error ? rawError.message : '加载组织架构失败'
    } finally {
      loading.value = false
    }
  }

  /** 扁平化后的启用节点，用于下拉选择；停用节点不参与业务选择 */
  const options = computed(() => flatten(tree.value).filter((item) => item.status === 'ACTIVE'))

  /** 可选的班级（只保留启用的节点） */
  const classOptions = computed(() =>
    options.value.filter((item) => item.type === 'CLASS' && item.status === 'ACTIVE'),
  )

  /** 可选的正式组织归属（学校 / 院系 / 专业） */
  const staffOrganizationOptions = computed(() =>
    options.value.filter(
      (item) => STAFF_ORGANIZATION_TYPES.includes(item.type) && item.status === 'ACTIVE',
    ),
  )

  /** 手动刷新反馈至少保持 500ms，让组织树与详情骨架都能被看见 */
  const refreshing = ref(false)
  let refreshTimer: ReturnType<typeof setTimeout> | undefined

  async function refresh(): Promise<void> {
    if (refreshTimer !== undefined) {
      clearTimeout(refreshTimer)
      refreshTimer = undefined
    }

    refreshing.value = true
    const started = Date.now()

    try {
      await load()
    } finally {
      refreshTimer = setTimeout(
        () => {
          refreshing.value = false
          refreshTimer = undefined
        },
        Math.max(0, 500 - (Date.now() - started)),
      )
    }
  }

  onScopeDispose(() => {
    if (refreshTimer !== undefined) clearTimeout(refreshTimer)
  })

  onMounted(() => {
    void load()
  })

  return {
    tree,
    options,
    classOptions,
    staffOrganizationOptions,
    loading,
    refreshing,
    error,
    reload: load,
    refresh,
  }
}
