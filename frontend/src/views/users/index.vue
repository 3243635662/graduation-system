<script setup lang="ts">
/**
 * 账号管理 /users
 *
 * 后端当前只提供账号查询（GET /users、GET /users/:id），没有 PATCH /users/:id，
 * 因此本页只做「列表 + 详情」，不提供状态修改入口，避免调用不存在的接口。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import StatusBadge from '@/components/status-badge.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useListQuery } from '@/composables/use-list-query'
import { useSubmitAction } from '@/composables/use-submit-action'
import {
  ROLE_BADGE_COLOR_VAR,
  ROLE_BADGE_FALLBACK_COLOR_VAR,
  ROLE_SHORT_LABEL,
  USER_STATUS_LABEL,
  USER_STATUS_OPTIONS,
  USER_STATUS_TONE,
} from '@/constants/rbac-labels'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import { getUser, listUsers, updateUserAccount } from '@/services/api/users.api'
import type { UserAccountItem, UserListQuery } from '@/services/types/rbac.type'
import { useAuthStore } from '@/stores/auth'
import { profileSchema } from '@/validators/auth.schema'
import { firstIssueMessage } from '@/validators/rbac.schema'
import type { UserStatus } from '@graduation/shared'
import { MoreHorizontalIcon, RefreshCwIcon, SearchIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

type UserFilters = Omit<UserListQuery, 'page' | 'pageSize'>

const keyword = ref('')
const statusFilter = ref<string>('ALL')

const filters = (): UserFilters => ({
  keyword: keyword.value.trim() || undefined,
  status: statusFilter.value === 'ALL' ? undefined : (statusFilter.value as UserFilters['status']),
})

const {
  rows,
  total,
  page,
  pageSize,
  loading,
  error,
  reload,
  refresh,
  refreshing,
  search,
  changePage,
  changePageSize,
} = useListQuery<UserAccountItem, UserFilters>({
  fetcher: (params) => listUsers(params),
  filters,
})

const authStore = useAuthStore()
const { submitting, submit } = useSubmitAction()
const { t, te } = useI18n()

/** 表单校验的 message 可能是 i18n key，展示前统一翻译 */
function formatMsg(message: string): string {
  return te(message) ? t(message) : message
}

/** 只有具备 user:update 的账号才显示编辑与状态变更入口 */
const canUpdateUsers = computed(() => authStore.user?.permissions.includes('user:update') ?? false)

const columns: DataTableColumn[] = [
  { key: 'realName', title: '姓名', width: '14%' },
  { key: 'email', title: '邮箱', width: '22%' },
  { key: 'profiles', title: '档案', width: '16%', hideOnMobile: true },
  { key: 'roles', title: '角色', width: '20%' },
  { key: 'status', title: '账号状态', width: '10%', align: 'center' },
  { key: 'lastLoginAt', title: '最近登录', width: '12%', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '6%', align: 'center' },
]

function handleStatusChange(value: unknown): void {
  statusFilter.value = String(value ?? 'ALL')
  void search()
}

function handleKeywordChange(value: string | number): void {
  keyword.value = String(value)
}

function handleSearch(): void {
  void search()
}

function handleReset(): void {
  keyword.value = ''
  statusFilter.value = 'ALL'
  void search()
}

// ——————————————————————————————————————————————
// 详情抽屉
// ——————————————————————————————————————————————

const detailOpen = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const detail = ref<UserAccountItem | null>(null)

async function openDetail(row: UserAccountItem): Promise<void> {
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = ''
  detail.value = null

  try {
    detail.value = await getUser(row.id)
  } catch (rawError) {
    detailError.value = rawError instanceof Error ? rawError.message : '加载用户详情失败'
  } finally {
    detailLoading.value = false
  }
}

function handleRowClick(row: UserAccountItem): void {
  void openDetail(row)
}

// ——————————————————————————————————————————————
// 编辑资料与状态
// ——————————————————————————————————————————————

const editOpen = ref(false)
const editTarget = ref<UserAccountItem | null>(null)
const editForm = ref({ realName: '', phone: '' })

function openEdit(row: UserAccountItem): void {
  editTarget.value = row
  editForm.value = { realName: row.realName, phone: row.phone ?? '' }
  editOpen.value = true
}

async function submitEdit(): Promise<void> {
  const target = editTarget.value

  if (!target) return

  const parsed = profileSchema.safeParse(editForm.value)

  if (!parsed.success) {
    toast.error(formatMsg(firstIssueMessage(parsed.error)))

    return
  }

  await submit(
    () =>
      updateUserAccount(target.id, {
        realName: parsed.data.realName,
        phone: parsed.data.phone || null,
      }),
    {
      success: '账号资料已更新',
      onSuccess: async () => {
        editOpen.value = false
        await reload()

        if (detail.value?.id === target.id) {
          detail.value = await getUser(target.id)
        }
      },
    },
  )
}

async function changeStatus(row: UserAccountItem, status: UserStatus): Promise<void> {
  if (row.status === status) return

  if (row.id === authStore.user?.id && status !== 'ACTIVE') {
    toast.error('不能禁用或锁定自己的账号')
    return
  }

  await submit(() => updateUserAccount(row.id, { status }), {
    success: `账号状态已更新为${USER_STATUS_LABEL[status]}`,
    onSuccess: async () => {
      await reload()

      if (detail.value?.id === row.id) {
        detail.value = await getUser(row.id)
      }
    },
  })
}

/** 完整角色描述：角色名 + 组织范围，用于悬停提示与详情抽屉 */
function roleLabel(role: UserAccountItem['roles'][number]): string {
  return role.scopeOrgUnitName ? `${role.name} · ${role.scopeOrgUnitName}` : role.name
}

/** 列表使用的角色简称；未登记的新角色回退到完整名称 */
function roleShortLabel(role: UserAccountItem['roles'][number]): string {
  return ROLE_SHORT_LABEL[role.code] ?? role.name
}

interface RoleBadgeItem {
  code: string
  label: string
  count: number
  title: string
}

interface RoleBadgeSummary {
  visible: RoleBadgeItem[]
  restCount: number
}

/**
 * 同一角色可能被授予多个组织范围（例如同时协管两个班级）。
 * 列表按角色去重合并，避免出现「协管员 协管员」；完整范围保留在 title。
 */
function buildRoleBadges(roles: UserAccountItem['roles']): RoleBadgeItem[] {
  const grouped = new Map<string, RoleBadgeItem>()

  for (const role of roles) {
    const existing = grouped.get(role.code)

    if (existing) {
      existing.count += 1
      existing.title = `${existing.title}\n${roleLabel(role)}`
      continue
    }

    grouped.set(role.code, {
      code: role.code,
      label: roleShortLabel(role),
      count: 1,
      title: roleLabel(role),
    })
  }

  return [...grouped.values()]
}

/** 每行最多展示两个角色，其余折叠为 +N，保证行高与起始位置稳定 */
const roleBadgesByUserId = computed(() => {
  const map = new Map<string, RoleBadgeSummary>()

  for (const row of rows.value) {
    const badges = buildRoleBadges(row.roles)

    map.set(row.id, {
      visible: badges.slice(0, 2),
      restCount: Math.max(0, badges.length - 2),
    })
  }

  return map
})
</script>

<template>
  <BasicPage title="账号管理" description="查看授权组织范围内的账号、角色与人员档案摘要。">
    <template #actions>
      <Button variant="outline" :disabled="loading" @click="refresh">
        <RefreshCwIcon :class="refreshing && 'animate-spin'" />
        刷新
      </Button>
    </template>

    <div class="flex flex-col gap-4">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div class="relative flex-1 sm:max-w-xs">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            :model-value="keyword"
            class="pl-9"
            placeholder="搜索姓名或邮箱"
            @update:model-value="handleKeywordChange"
            @keyup.enter="handleSearch"
          />
        </div>

        <Select :model-value="statusFilter" @update:model-value="handleStatusChange">
          <SelectTrigger class="w-full sm:w-[140px]" aria-label="账号状态">
            <SelectValue placeholder="全部状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">全部状态</SelectItem>
            <SelectItem v-for="item in USER_STATUS_OPTIONS" :key="item.value" :value="item.value">
              {{ item.label }}
            </SelectItem>
          </SelectContent>
        </Select>

        <div class="flex items-center gap-2">
          <Button @click="handleSearch">
            <SearchIcon />
            查询
          </Button>
          <Button variant="ghost" @click="handleReset">重置</Button>
        </div>
      </div>

      <DataTable
        :columns="columns"
        :rows="rows"
        :loading="loading"
        :error="error"
        :total="total"
        :page="page"
        :page-size="pageSize"
        table-class="table-fixed"
        cell-class="px-3"
        clickable
        empty-title="没有匹配的账号"
        empty-description="调整搜索条件或状态筛选后重试。"
        @update:page="changePage"
        @update:page-size="changePageSize"
        @row-click="handleRowClick"
      >
        <template #cell-realName="{ row }">
          <span class="font-medium">{{ row.realName }}</span>
        </template>

        <template #cell-email="{ row }">
          <span class="block max-w-[200px] truncate text-muted-foreground">{{ row.email }}</span>
        </template>

        <template #cell-status="{ row }">
          <StatusBadge
            :label="USER_STATUS_LABEL[row.status]"
            :tone="USER_STATUS_TONE[row.status]"
          />
        </template>

        <template #cell-roles="{ row }">
          <div v-if="row.roles.length" class="flex flex-nowrap items-center gap-1 overflow-hidden">
            <Badge
              v-for="badge in roleBadgesByUserId.get(row.id)?.visible ?? []"
              :key="badge.code"
              variant="outline"
              class="role-badge h-5 max-w-[90px] shrink-0 border-transparent px-2 py-0 text-[11px] font-normal leading-none"
              :style="{
                '--role-color': ROLE_BADGE_COLOR_VAR[badge.code] ?? ROLE_BADGE_FALLBACK_COLOR_VAR,
                color: 'var(--role-fg)',
              }"
              :title="badge.title"
            >
              <span class="truncate">
                {{ badge.count > 1 ? `${badge.label} ×${badge.count}` : badge.label }}
              </span>
            </Badge>
            <Badge
              v-if="(roleBadgesByUserId.get(row.id)?.restCount ?? 0) > 0"
              variant="outline"
              class="h-5 shrink-0 px-2 py-0 text-[11px] font-normal leading-none"
              title="更多角色请查看账号详情"
            >
              +{{ roleBadgesByUserId.get(row.id)?.restCount }}
            </Badge>
          </div>
          <span v-else class="text-muted-foreground">—</span>
        </template>

        <template #cell-profiles="{ row }">
          <div class="flex flex-wrap items-center gap-1">
            <Badge
              v-if="row.studentProfile"
              variant="outline"
              class="max-w-[190px] min-w-0 font-normal"
            >
              <span class="min-w-0 truncate">学生 · {{ row.studentProfile.studentNo }}</span>
            </Badge>
            <Badge
              v-if="row.teacherProfile"
              variant="outline"
              class="max-w-[190px] min-w-0 font-normal"
            >
              <span class="min-w-0 truncate">教师 · {{ row.teacherProfile.teacherNo }}</span>
            </Badge>
            <span v-if="!row.studentProfile && !row.teacherProfile" class="text-muted-foreground">
              —
            </span>
          </div>
        </template>

        <template #cell-lastLoginAt="{ row }">
          <span class="text-xs text-muted-foreground">{{ formatDateTime(row.lastLoginAt) }}</span>
        </template>

        <template #cell-actions="{ row }">
          <div class="flex justify-center" @click.stop>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" aria-label="更多操作">
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-44">
                <DropdownMenuItem @click="openDetail(row)">查看详情</DropdownMenuItem>
                <template v-if="canUpdateUsers">
                  <DropdownMenuItem @click="openEdit(row)">编辑资料</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    v-for="item in USER_STATUS_OPTIONS"
                    :key="item.value"
                    :disabled="
                      row.status === item.value ||
                      (row.id === authStore.user?.id && item.value !== 'ACTIVE')
                    "
                    @click="changeStatus(row, item.value)"
                  >
                    设为{{ item.label }}
                  </DropdownMenuItem>
                </template>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </template>
      </DataTable>
    </div>

    <Dialog v-model:open="editOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>编辑账号资料</DialogTitle>
          <DialogDescription>
            仅修改真名与手机号；邮箱、角色与组织归属请通过对应功能维护。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <Label for="edit-real-name">真名</Label>
            <Input
              id="edit-real-name"
              :model-value="editForm.realName"
              @update:model-value="editForm.realName = String($event)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="edit-phone">手机号</Label>
            <Input
              id="edit-phone"
              :model-value="editForm.phone"
              placeholder="留空表示未填写"
              @update:model-value="editForm.phone = String($event)"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="editOpen = false">取消</Button>
          <Button :disabled="submitting" @click="submitEdit">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Sheet v-model:open="detailOpen">
      <SheetContent class="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>账号详情</SheetTitle>
          <SheetDescription>账号基础信息、角色授权与人员档案摘要。</SheetDescription>
        </SheetHeader>

        <div class="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
          <div v-if="detailLoading" class="flex flex-col gap-2">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-4 w-2/3" />
            <Skeleton class="h-20 w-full" />
          </div>

          <p v-else-if="detailError" class="text-sm text-destructive">{{ detailError }}</p>

          <template v-else-if="detail">
            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">基础信息</h3>
              <dl class="grid grid-cols-3 gap-y-2 text-sm">
                <dt class="text-muted-foreground">姓名</dt>
                <dd class="col-span-2 font-medium">{{ detail.realName }}</dd>
                <dt class="text-muted-foreground">邮箱</dt>
                <dd class="col-span-2 break-all">{{ detail.email }}</dd>
                <dt class="text-muted-foreground">手机号</dt>
                <dd class="col-span-2">{{ orPlaceholder(detail.phone) }}</dd>
                <dt class="text-muted-foreground">账号状态</dt>
                <dd class="col-span-2">
                  <StatusBadge
                    :label="USER_STATUS_LABEL[detail.status]"
                    :tone="USER_STATUS_TONE[detail.status]"
                  />
                </dd>
                <dt class="text-muted-foreground">创建时间</dt>
                <dd class="col-span-2">{{ formatDateTime(detail.createdAt) }}</dd>
                <dt class="text-muted-foreground">最近登录</dt>
                <dd class="col-span-2">{{ formatDateTime(detail.lastLoginAt) }}</dd>
              </dl>
            </section>

            <Separator />

            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">角色授权</h3>
              <p v-if="detail.roles.length === 0" class="text-sm text-muted-foreground">
                当前范围内没有可见的角色授权。
              </p>
              <ul v-else class="flex flex-col gap-2">
                <li
                  v-for="role in detail.roles"
                  :key="role.id"
                  class="rounded-md border p-2.5 text-sm"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-medium">{{ role.name }}</span>
                    <StatusBadge
                      :label="role.isEffective ? '已生效' : '未生效'"
                      :tone="role.isEffective ? 'success' : 'neutral'"
                    />
                  </div>
                  <p class="mt-1 text-xs text-muted-foreground">
                    范围：{{ role.scopeOrgUnitName ?? '全局' }} · 生效至
                    {{ role.validUntil ? formatDateTime(role.validUntil) : '长期' }}
                  </p>
                </li>
              </ul>
            </section>

            <Separator />

            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">学生档案</h3>
              <div v-if="detail.studentProfile" class="rounded-md border p-2.5 text-sm">
                <p>学号：{{ detail.studentProfile.studentNo }}</p>
                <p class="text-muted-foreground">
                  班级：{{ detail.studentProfile.className ?? '未分班' }}
                </p>
              </div>
              <p v-else class="text-sm text-muted-foreground">无可见学生档案。</p>
            </section>

            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">教师档案</h3>
              <div v-if="detail.teacherProfile" class="rounded-md border p-2.5 text-sm">
                <p>教师编号：{{ detail.teacherProfile.teacherNo }}</p>
                <p class="text-muted-foreground">
                  所属组织：{{ detail.teacherProfile.organizationName }}
                </p>
              </div>
              <p v-else class="text-sm text-muted-foreground">无可见教师档案。</p>
            </section>
          </template>
        </div>
      </SheetContent>
    </Sheet>
  </BasicPage>
</template>
