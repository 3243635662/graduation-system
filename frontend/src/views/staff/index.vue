<script setup lang="ts">
/**
 * 教职工档案 /staff
 *
 * 两个 Tab 对应两套真实接口：
 * - 全部人员：工作人员档案（personnel-profiles），维护工号、岗位、正式组织归属与任职状态；
 * - 仅教师：教师档案（teacher-profiles），维护教师编号与职称，并可把工作人员提升为教师。
 *
 * 教师身份挂在工作人员档案下，因此「提升为教师」必须选择一个已存在的工作人员。
 */
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
import MailBatchSendDialog from '@/components/mail-batch-send-dialog.vue'
import RefreshButton from '@/components/refresh-button.vue'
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useListQuery } from '@/composables/use-list-query'
import { useOrganizationOptions } from '@/composables/use-organization-options'
import { useSubmitAction } from '@/composables/use-submit-action'
import {
  EMPLOYMENT_STATUS_LABEL,
  EMPLOYMENT_STATUS_OPTIONS,
  EMPLOYMENT_STATUS_TONE,
  ORGANIZATION_TYPE_LABEL,
  USER_STATUS_LABEL,
  USER_STATUS_TONE,
} from '@/constants/rbac-labels'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import * as personnelApi from '@/services/api/personnel.api'
import * as teachersApi from '@/services/api/teachers.api'
import type {
  EmploymentStatus,
  PersonnelListQuery,
  PersonnelProfileDetail,
  PersonnelProfileItem,
  TeacherListQuery,
  TeacherProfileItem,
  UserAccountItem,
} from '@/services/types/rbac.type'
import { useAuthStore } from '@/stores/auth'
import {
  firstIssueMessage,
  personnelCreateSchema,
  personnelEditSchema,
  teacherCreateSchema,
  teacherEditSchema,
  toOptionalText,
} from '@/validators/rbac.schema'
import { MailIcon, MoreHorizontalIcon, PlusIcon, SearchIcon, UploadIcon, XIcon } from '@lucide/vue'
import { computed, ref, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import ImportWorkbench from '../_shared/import-workbench.vue'
import UserPicker from '../_shared/user-picker.vue'

const route = useRoute()
const router = useRouter()
const isImportView = computed(() => route.query.view === 'import')

function openImportView(): void {
  void router.push({ query: { ...route.query, view: 'import' } })
}

function exitImportView(): void {
  const nextQuery = { ...route.query }
  delete nextQuery.view
  void router.push({ query: nextQuery })
}

type PersonnelFilters = Omit<PersonnelListQuery, 'page' | 'pageSize'>
type TeacherFilters = Omit<TeacherListQuery, 'page' | 'pageSize'>

const activeTab = ref('all')
const { staffOrganizationOptions } = useOrganizationOptions()
const { submitting, submit } = useSubmitAction()

const authStore = useAuthStore()
const canCreatePersonnel = computed(
  () => authStore.user?.permissions.includes('personnel:profile:create') ?? false,
)
const canUpdatePersonnel = computed(
  () => authStore.user?.permissions.includes('personnel:profile:update') ?? false,
)
const canCreateTeacher = computed(
  () => authStore.user?.permissions.includes('teacher:profile:create') ?? false,
)
const canUpdateTeacher = computed(
  () => authStore.user?.permissions.includes('teacher:profile:update') ?? false,
)

// ——————————————————————————————————————————————
// Tab 1：工作人员
// ——————————————————————————————————————————————

const personnelKeyword = ref('')
const personnelStatus = ref('ALL')

const personnelList = useListQuery<PersonnelProfileItem, PersonnelFilters>({
  fetcher: (params) => personnelApi.listPersonnel(params),
  filters: () => ({
    keyword: personnelKeyword.value.trim() || undefined,
    status:
      personnelStatus.value === 'ALL' ? undefined : (personnelStatus.value as EmploymentStatus),
  }),
})

// 模板中直接使用的响应式引用（对象内嵌套的 ref 不会自动解包）
const personnelRows = personnelList.rows
const personnelTotal = personnelList.total
const personnelPage = personnelList.page
const personnelPageSize = personnelList.pageSize
const personnelLoading = personnelList.loading
const personnelError = personnelList.error
const selectedPersonnelKeys = ref<string[]>([])
const personnelSelectionMode = ref(false)
const selectedPersonnelCount = computed(() => selectedPersonnelKeys.value.length)
const isPersonnelRowSelectable = (row: PersonnelProfileItem): boolean =>
  !row.isActivated && Boolean(row.email)

type PersonnelActivationTarget =
  | { mode: 'all' }
  | { mode: 'selected'; profileIds: string[] }
  | { mode: 'single'; profileId: string; employeeNo: string | null; email: string | null }

const activationDialog = shallowRef<InstanceType<typeof MailBatchSendDialog> | null>(null)
const activationOpen = ref(false)
const activationSending = ref(false)
const activationTarget = ref<PersonnelActivationTarget>({ mode: 'all' })
const activationResult = shallowRef<{
  total: number
  sent: number
  failed: number
  errors?: Array<{ employeeNo: string; reason: string }>
} | null>(null)

const activationDescription = computed(() => {
  const target = activationTarget.value
  if (target.mode === 'single') {
    return `将向 ${target.employeeNo ?? '无工号'}（${target.email ?? '未填写邮箱'}）发送新的激活码。`
  }
  if (target.mode === 'selected')
    return `将向已选中的 ${target.profileIds.length} 位未激活教职工发送激活码。`
  return '将向当前授权组织范围内全部已登记邮箱且尚未激活的教职工发送激活码。'
})

function openPersonnelActivation(target: PersonnelActivationTarget): void {
  activationTarget.value = target
  activationResult.value = null
  activationOpen.value = true
}

function openSelectedPersonnelActivation(): void {
  if (selectedPersonnelKeys.value.length === 0) return
  openPersonnelActivation({ mode: 'selected', profileIds: [...selectedPersonnelKeys.value] })
}

async function handleSendPersonnelActivations(): Promise<void> {
  const target = activationTarget.value
  activationSending.value = true
  try {
    const result =
      target.mode === 'single'
        ? await personnelApi.sendPersonnelActivation(target.profileId)
        : await personnelApi.sendPersonnelActivations(
            target.mode === 'selected' ? { profileIds: target.profileIds } : {},
          )
    activationResult.value = result
    const firstError = result.errors[0]
    const summary = `已发送 ${result.sent} 封，失败 ${result.failed} 封${firstError ? `（${firstError.employeeNo}：${firstError.reason}）` : ''}`
    if (result.failed > 0) toast.warning(summary)
    else if (result.sent > 0) toast.success(summary)
    void personnelList.reload()
    void teacherList.reload()
  } catch (error) {
    activationDialog.value?.markFailed()
    toast.error(error instanceof Error ? error.message : '发送失败')
  } finally {
    activationSending.value = false
  }
}

const personnelEmailOpen = ref(false)
const personnelEmailTarget = ref<PersonnelProfileItem | null>(null)
const personnelEmailValue = ref('')

function openPersonnelEmail(row: PersonnelProfileItem): void {
  if (row.isActivated) return
  personnelEmailTarget.value = row
  personnelEmailValue.value = row.email ?? ''
  personnelEmailOpen.value = true
}

async function savePersonnelEmail(): Promise<void> {
  const target = personnelEmailTarget.value
  if (!target) return
  try {
    await personnelApi.correctPersonnelEmail(target.id, personnelEmailValue.value)
    toast.success('档案邮箱已更新，可以发送激活码')
    personnelEmailOpen.value = false
    void personnelList.reload()
    void teacherList.reload()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '邮箱更新失败')
  }
}

const personnelColumns: DataTableColumn[] = [
  { key: 'realName', title: '姓名', width: '13%' },
  { key: 'employeeNo', title: '工号', width: '12%' },
  { key: 'organizationName', title: '组织归属', width: '17%' },
  { key: 'positionName', title: '岗位', width: '14%', hideOnMobile: true },
  { key: 'status', title: '任职状态', width: '11%', align: 'center' },
  { key: 'teacherFlag', title: '教师身份', width: '15%', align: 'center' },
  { key: 'accountStatus', title: '账号状态', width: '15%', align: 'center', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '7%', align: 'center' },
]

// ——————————————————————————————————————————————
// Tab 2：教师
// ——————————————————————————————————————————————

const teacherKeyword = ref('')
const teacherStatus = ref('ALL')

const teacherList = useListQuery<TeacherProfileItem, TeacherFilters>({
  fetcher: (params) => teachersApi.listTeachers(params),
  filters: () => ({
    keyword: teacherKeyword.value.trim() || undefined,
    employmentStatus:
      teacherStatus.value === 'ALL' ? undefined : (teacherStatus.value as EmploymentStatus),
  }),
})

const teacherRows = teacherList.rows
const teacherTotal = teacherList.total
const teacherPage = teacherList.page
const teacherPageSize = teacherList.pageSize
const teacherLoading = teacherList.loading
const teacherError = teacherList.error

const teacherColumns: DataTableColumn[] = [
  { key: 'realName', title: '姓名', width: '16%' },
  { key: 'teacherNo', title: '教师编号', width: '15%' },
  { key: 'title', title: '职称', width: '14%' },
  { key: 'organizationName', title: '组织归属', width: '24%' },
  { key: 'status', title: '在职状态', width: '12%', align: 'center' },
  { key: 'accountStatus', title: '账号状态', width: '12%', align: 'center', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '7%', align: 'center' },
]

// ——————————————————————————————————————————————
// 工作人员：新建 / 编辑 / 状态
// ——————————————————————————————————————————————

const personnelCreateOpen = ref(false)
const personnelCreateUser = ref<UserAccountItem | null>(null)
const personnelCreateForm = ref({
  employeeNo: '',
  primaryOrganizationUnitId: '',
  positionName: '',
})

function openPersonnelCreate(): void {
  personnelCreateUser.value = null
  personnelCreateForm.value = { employeeNo: '', primaryOrganizationUnitId: '', positionName: '' }
  personnelCreateOpen.value = true
}

async function submitPersonnelCreate(): Promise<void> {
  const parsed = personnelCreateSchema.safeParse({
    userId: personnelCreateUser.value?.id ?? '',
    ...personnelCreateForm.value,
  })

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  const ok = await submit(
    () =>
      personnelApi.createPersonnel({
        userId: parsed.data.userId,
        employeeNo: toOptionalText(parsed.data.employeeNo),
        primaryOrganizationUnitId: parsed.data.primaryOrganizationUnitId,
        positionName: toOptionalText(parsed.data.positionName),
      }),
    {
      success: '工作人员档案已创建',
      onSuccess: () => {
        personnelCreateOpen.value = false
        void personnelList.reload()
      },
    },
  )

  if (ok)
    personnelCreateForm.value = { employeeNo: '', primaryOrganizationUnitId: '', positionName: '' }
}

const personnelEditOpen = ref(false)
const personnelEditTarget = ref<PersonnelProfileItem | null>(null)
const personnelEditForm = ref({ employeeNo: '', positionName: '', primaryOrganizationUnitId: '' })

function openPersonnelEdit(row: PersonnelProfileItem): void {
  personnelEditTarget.value = row
  personnelEditForm.value = {
    employeeNo: row.employeeNo ?? '',
    positionName: row.positionName ?? '',
    primaryOrganizationUnitId: row.organizationId,
  }
  personnelEditOpen.value = true
}

async function submitPersonnelEdit(): Promise<void> {
  const target = personnelEditTarget.value

  if (!target) return

  const parsed = personnelEditSchema.safeParse(personnelEditForm.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      personnelApi.updatePersonnel(target.id, {
        employeeNo: toOptionalText(parsed.data.employeeNo) ?? null,
        positionName: toOptionalText(parsed.data.positionName) ?? null,
        primaryOrganizationUnitId: parsed.data.primaryOrganizationUnitId,
      }),
    {
      success: '工作人员档案已更新',
      onSuccess: () => {
        personnelEditOpen.value = false
        void personnelList.reload()
        void teacherList.reload()
      },
    },
  )
}

const statusOpen = ref(false)
const statusMode = ref<'personnel' | 'teacher'>('personnel')
const statusTargetName = ref('')
const statusTargetId = ref('')
const nextStatus = ref<EmploymentStatus>('ACTIVE')

function openStatus(
  target: PersonnelProfileItem | TeacherProfileItem,
  mode: 'personnel' | 'teacher',
): void {
  statusMode.value = mode
  statusTargetId.value = target.id
  statusTargetName.value = `${target.realName}（${mode === 'personnel' ? ((target as PersonnelProfileItem).employeeNo ?? '无工号') : (target as TeacherProfileItem).teacherNo}）`
  nextStatus.value = target.status
  statusOpen.value = true
}

function handleNextStatus(value: unknown): void {
  nextStatus.value = String(value) as EmploymentStatus
}

async function submitStatus(): Promise<void> {
  await submit(
    () =>
      statusMode.value === 'personnel'
        ? personnelApi.updatePersonnelStatus(statusTargetId.value, nextStatus.value)
        : teachersApi.updateTeacherStatus(statusTargetId.value, nextStatus.value),
    {
      success: '任职状态已更新',
      onSuccess: () => {
        statusOpen.value = false
        void personnelList.reload()
        void teacherList.reload()
      },
    },
  )
}

// ——————————————————————————————————————————————
// 工作人员 / 教师详情
// ——————————————————————————————————————————————

const detailOpen = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const detailTitle = ref('工作人员详情')
const personnelDetail = ref<PersonnelProfileDetail | null>(null)

async function openPersonnelDetail(row: PersonnelProfileItem): Promise<void> {
  detailTitle.value = '工作人员详情'
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = ''
  personnelDetail.value = null

  try {
    personnelDetail.value = await personnelApi.getPersonnel(row.id)
  } catch (rawError) {
    detailError.value = rawError instanceof Error ? rawError.message : '加载工作人员详情失败'
  } finally {
    detailLoading.value = false
  }
}

/** 教师详情复用工作人员详情，教师身份挂在工作人员档案上 */
async function openTeacherDetail(row: TeacherProfileItem): Promise<void> {
  detailTitle.value = '教师详情'
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = ''
  personnelDetail.value = null

  try {
    personnelDetail.value = await personnelApi.getPersonnel(row.personnelProfileId)
  } catch (rawError) {
    detailError.value = rawError instanceof Error ? rawError.message : '加载教师详情失败'
  } finally {
    detailLoading.value = false
  }
}

function clearPersonnelSearch(): void {
  personnelKeyword.value = ''
  void personnelList.search()
}

function clearTeacherSearch(): void {
  teacherKeyword.value = ''
  void teacherList.search()
}

// ——————————————————————————————————————————————
// 提升为教师 / 编辑教师
// ——————————————————————————————————————————————

const teacherCreateOpen = ref(false)
const teacherCreateForm = ref({ personnelProfileId: '', teacherNo: '', title: '' })
/** 可提升的工作人员候选（未具备教师身份） */
const teacherCandidates = ref<PersonnelProfileItem[]>([])
const candidateKeyword = ref('')
const candidateLoading = ref(false)

async function searchCandidates(): Promise<void> {
  candidateLoading.value = true

  try {
    const result = await personnelApi.listPersonnel({
      page: 1,
      pageSize: 20,
      keyword: candidateKeyword.value.trim() || undefined,
      teacherOnly: false,
    })

    teacherCandidates.value = result.list.filter((item) => !item.isTeacher)
  } catch {
    teacherCandidates.value = []
  } finally {
    candidateLoading.value = false
  }
}

function openTeacherCreate(preselected?: PersonnelProfileItem): void {
  teacherCreateForm.value = {
    personnelProfileId: preselected?.id ?? '',
    teacherNo: preselected?.teacherNo ?? '',
    title: preselected?.title ?? '',
  }
  teacherCreateOpen.value = true
  void searchCandidates()
}

function chooseCandidate(item: PersonnelProfileItem): void {
  teacherCreateForm.value.personnelProfileId = item.id
  teacherCreateForm.value.teacherNo = item.employeeNo ?? ''
}

const selectedCandidate = computed(() =>
  teacherCandidates.value.find((item) => item.id === teacherCreateForm.value.personnelProfileId),
)

async function submitTeacherCreate(): Promise<void> {
  const parsed = teacherCreateSchema.safeParse(teacherCreateForm.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      teachersApi.createTeacher({
        personnelProfileId: parsed.data.personnelProfileId,
        teacherNo: parsed.data.teacherNo,
        title: toOptionalText(parsed.data.title) ?? null,
      }),
    {
      success: '已为该工作人员创建教师身份',
      onSuccess: () => {
        teacherCreateOpen.value = false
        void personnelList.reload()
        void teacherList.reload()
      },
    },
  )
}

const teacherEditOpen = ref(false)
const teacherEditTarget = ref<TeacherProfileItem | null>(null)
const teacherEditForm = ref({ teacherNo: '', title: '' })

function openTeacherEdit(row: TeacherProfileItem): void {
  teacherEditTarget.value = row
  teacherEditForm.value = { teacherNo: row.teacherNo, title: row.title ?? '' }
  teacherEditOpen.value = true
}

async function submitTeacherEdit(): Promise<void> {
  const target = teacherEditTarget.value

  if (!target) return

  const parsed = teacherEditSchema.safeParse(teacherEditForm.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      teachersApi.updateTeacher(target.id, {
        teacherNo: parsed.data.teacherNo,
        title: toOptionalText(parsed.data.title) ?? null,
      }),
    {
      success: '教师档案已更新',
      onSuccess: () => {
        teacherEditOpen.value = false
        void teacherList.reload()
        void personnelList.reload()
      },
    },
  )
}
</script>

<template>
  <ImportWorkbench
    v-if="isImportView"
    type="PERSONNEL_ROSTER"
    @back="exitImportView"
    @completed="
      () => {
        void personnelList.reload()
        void teacherList.reload()
      }
    "
  />

  <BasicPage
    v-else
    title="教职工档案"
    description="维护工作人员的工号、岗位与组织归属，并为在职人员创建教师身份。"
  >
    <template #actions>
      <RefreshButton
        :loading="personnelLoading || teacherLoading"
        @click="
          () => {
            void personnelList.reload()
            void teacherList.reload()
          }
        "
      />
      <Button
        v-if="canCreatePersonnel || canCreateTeacher"
        variant="outline"
        :disabled="personnelLoading || teacherLoading"
        @click="openImportView"
      >
        <UploadIcon />
        批量导入
      </Button>
      <Button v-if="activeTab === 'all' && canCreatePersonnel" @click="openPersonnelCreate">
        <PlusIcon />
        新建工作人员
      </Button>
      <Button v-else-if="activeTab === 'teachers' && canCreateTeacher" @click="openTeacherCreate()">
        <PlusIcon />
        新增教师身份
      </Button>
    </template>

    <Tabs v-model="activeTab">
      <TabsList>
        <TabsTrigger value="all">全部人员</TabsTrigger>
        <TabsTrigger value="teachers">仅教师</TabsTrigger>
      </TabsList>

      <!-- 全部人员 -->
      <TabsContent value="all" class="flex flex-col gap-4 pt-3">
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div class="relative flex-1 sm:max-w-xs">
            <SearchIcon
              class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              :model-value="personnelKeyword"
              class="pr-8 pl-9"
              placeholder="搜索姓名、工号或邮箱"
              @update:model-value="personnelKeyword = String($event)"
              @keyup.enter="personnelList.search"
            />
            <button
              v-if="personnelKeyword"
              type="button"
              class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
              aria-label="清空搜索"
              @click="clearPersonnelSearch"
            >
              <XIcon class="size-3.5" />
            </button>
          </div>

          <Select
            :model-value="personnelStatus"
            @update:model-value="
              (value) => {
                personnelStatus = String(value ?? 'ALL')
                void personnelList.search()
              }
            "
          >
            <SelectTrigger class="w-full sm:w-[140px]" aria-label="任职状态">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部状态</SelectItem>
              <SelectItem
                v-for="item in EMPLOYMENT_STATUS_OPTIONS"
                :key="item.value"
                :value="item.value"
              >
                {{ item.label }}
              </SelectItem>
            </SelectContent>
          </Select>

          <div class="flex items-center gap-2">
            <Button @click="personnelList.search">
              <SearchIcon />
              查询
            </Button>
            <Button
              variant="ghost"
              @click="
                () => {
                  personnelKeyword = ''
                  personnelStatus = 'ALL'
                  void personnelList.search()
                }
              "
            >
              重置
            </Button>
          </div>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2"
        >
          <p class="text-xs text-muted-foreground">账号激活通过登记邮箱发送一次性激活码。</p>
          <div class="flex flex-wrap items-center gap-2">
            <Button
              v-if="canUpdatePersonnel"
              variant="outline"
              size="sm"
              @click="
                () => {
                  personnelSelectionMode = !personnelSelectionMode
                  selectedPersonnelKeys = []
                }
              "
            >
              {{ personnelSelectionMode ? '完成选择' : '选择发送对象' }}
            </Button>
            <Button
              v-if="canUpdatePersonnel"
              variant="secondary"
              size="sm"
              @click="openPersonnelActivation({ mode: 'all' })"
            >
              <MailIcon data-icon="inline-start" />
              批量发送激活码
            </Button>
          </div>
        </div>

        <div
          v-if="personnelSelectionMode && selectedPersonnelCount > 0"
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2"
        >
          <p class="text-xs text-muted-foreground">
            已选择 {{ selectedPersonnelCount }} 位未激活教职工
          </p>
          <Button size="sm" variant="secondary" @click="openSelectedPersonnelActivation">
            <MailIcon data-icon="inline-start" />
            批量发送激活码（已选 {{ selectedPersonnelCount }} 位）
          </Button>
        </div>

        <DataTable
          :columns="personnelColumns"
          :rows="personnelRows"
          :loading="personnelLoading"
          :error="personnelError"
          :total="personnelTotal"
          :page="personnelPage"
          :page-size="personnelPageSize"
          table-class="table-fixed"
          cell-class="px-3"
          clickable
          :selectable="personnelSelectionMode"
          :selected-keys="selectedPersonnelKeys"
          :is-row-selectable="isPersonnelRowSelectable"
          empty-title="没有匹配的工作人员"
          empty-description="调整筛选条件，或为账号创建工作人员档案。"
          @update:page="personnelList.changePage"
          @update:page-size="personnelList.changePageSize"
          @update:selected-keys="selectedPersonnelKeys = $event.map(String)"
          @row-click="openPersonnelDetail"
        >
          <template #cell-realName="{ row }">
            <span class="font-medium">{{ row.realName }}</span>
          </template>

          <template #cell-employeeNo="{ row }">
            <span class="font-mono text-xs">{{ orPlaceholder(row.employeeNo) }}</span>
          </template>

          <template #cell-organizationName="{ row }">
            <div class="flex flex-col">
              <span>{{ row.organizationName }}</span>
              <span class="text-[11px] text-muted-foreground">
                {{ ORGANIZATION_TYPE_LABEL[row.organizationType] }}
              </span>
            </div>
          </template>

          <template #cell-positionName="{ row }">
            <span class="text-muted-foreground">{{ orPlaceholder(row.positionName) }}</span>
          </template>

          <template #cell-status="{ row }">
            <StatusBadge
              :label="EMPLOYMENT_STATUS_LABEL[row.status]"
              :tone="EMPLOYMENT_STATUS_TONE[row.status]"
              size="sm"
            />
          </template>

          <template #cell-teacherFlag="{ row }">
            <Badge
              v-if="row.isTeacher"
              variant="secondary"
              class="h-5 max-w-[140px] min-w-0 px-2 py-0 text-[11px] font-normal leading-none"
              :title="`教师 · ${row.teacherNo ?? '未编号'}`"
            >
              <span class="truncate">教师 · {{ row.teacherNo ?? '未编号' }}</span>
            </Badge>
            <span v-else class="text-xs text-muted-foreground">普通人员</span>
          </template>

          <template #cell-accountStatus="{ row }">
            <div class="flex flex-col items-center gap-1">
              <StatusBadge
                :label="USER_STATUS_LABEL[row.accountStatus]"
                :tone="USER_STATUS_TONE[row.accountStatus]"
                size="sm"
              />
              <Badge :variant="row.isActivated ? 'secondary' : 'outline'" class="text-[10px]">
                {{ row.isActivated ? '已激活' : '待激活' }}
              </Badge>
            </div>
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
                  <DropdownMenuItem @click="openPersonnelDetail(row)">查看详情</DropdownMenuItem>
                  <DropdownMenuItem v-if="canUpdatePersonnel" @click="openPersonnelEdit(row)">
                    编辑档案
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    v-if="canUpdatePersonnel && !row.isActivated"
                    :disabled="!row.email"
                    @click="
                      openPersonnelActivation({
                        mode: 'single',
                        profileId: row.id,
                        employeeNo: row.employeeNo,
                        email: row.email,
                      })
                    "
                  >
                    单独发送激活码
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    v-if="canUpdatePersonnel && !row.isActivated"
                    @click="openPersonnelEmail(row)"
                  >
                    修正档案邮箱
                  </DropdownMenuItem>
                  <DropdownMenuSeparator v-if="canUpdatePersonnel || canCreateTeacher" />
                  <DropdownMenuItem
                    v-if="canCreateTeacher && !row.isTeacher"
                    @click="openTeacherCreate(row)"
                  >
                    提升为教师
                  </DropdownMenuItem>
                  <DropdownMenuItem v-if="canUpdatePersonnel" @click="openStatus(row, 'personnel')">
                    修改任职状态
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </template>
        </DataTable>
      </TabsContent>

      <!-- 仅教师 -->
      <TabsContent value="teachers" class="flex flex-col gap-4 pt-3">
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div class="relative flex-1 sm:max-w-xs">
            <SearchIcon
              class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              :model-value="teacherKeyword"
              class="pr-8 pl-9"
              placeholder="搜索姓名、教师编号"
              @update:model-value="teacherKeyword = String($event)"
              @keyup.enter="teacherList.search"
            />
            <button
              v-if="teacherKeyword"
              type="button"
              class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
              aria-label="清空搜索"
              @click="clearTeacherSearch"
            >
              <XIcon class="size-3.5" />
            </button>
          </div>

          <Select
            :model-value="teacherStatus"
            @update:model-value="
              (value) => {
                teacherStatus = String(value ?? 'ALL')
                void teacherList.search()
              }
            "
          >
            <SelectTrigger class="w-full sm:w-[140px]" aria-label="在职状态">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部状态</SelectItem>
              <SelectItem
                v-for="item in EMPLOYMENT_STATUS_OPTIONS"
                :key="item.value"
                :value="item.value"
              >
                {{ item.label }}
              </SelectItem>
            </SelectContent>
          </Select>

          <div class="flex items-center gap-2">
            <Button @click="teacherList.search">
              <SearchIcon />
              查询
            </Button>
            <Button
              variant="ghost"
              @click="
                () => {
                  teacherKeyword = ''
                  teacherStatus = 'ALL'
                  void teacherList.search()
                }
              "
            >
              重置
            </Button>
          </div>
        </div>

        <DataTable
          :columns="teacherColumns"
          :rows="teacherRows"
          :loading="teacherLoading"
          :error="teacherError"
          :total="teacherTotal"
          :page="teacherPage"
          :page-size="teacherPageSize"
          table-class="table-fixed"
          cell-class="px-3"
          clickable
          empty-title="还没有教师档案"
          empty-description="在「全部人员」中把工作人员提升为教师。"
          @update:page="teacherList.changePage"
          @update:page-size="teacherList.changePageSize"
          @row-click="openTeacherDetail"
        >
          <template #cell-realName="{ row }">
            <span class="font-medium">{{ row.realName }}</span>
          </template>

          <template #cell-teacherNo="{ row }">
            <span class="font-mono text-xs">{{ row.teacherNo }}</span>
          </template>

          <template #cell-title="{ row }">
            <span class="text-muted-foreground">{{ orPlaceholder(row.title) }}</span>
          </template>

          <template #cell-organizationName="{ row }">
            <div class="flex flex-col">
              <span>{{ row.organizationName }}</span>
              <span class="text-[11px] text-muted-foreground">
                {{ ORGANIZATION_TYPE_LABEL[row.organizationType] }}
              </span>
            </div>
          </template>

          <template #cell-status="{ row }">
            <StatusBadge
              :label="EMPLOYMENT_STATUS_LABEL[row.status]"
              :tone="EMPLOYMENT_STATUS_TONE[row.status]"
              size="sm"
            />
          </template>

          <template #cell-accountStatus="{ row }">
            <StatusBadge
              :label="USER_STATUS_LABEL[row.accountStatus]"
              :tone="USER_STATUS_TONE[row.accountStatus]"
              size="sm"
            />
            <Badge :variant="row.isActivated ? 'secondary' : 'outline'" class="ml-1 text-[10px]">
              {{ row.isActivated ? '已激活' : '待激活' }}
            </Badge>
          </template>

          <template #cell-actions="{ row }">
            <div class="flex justify-center" @click.stop>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="icon-sm" aria-label="更多操作">
                    <MoreHorizontalIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-40">
                  <DropdownMenuItem @click="openTeacherDetail(row)">查看详情</DropdownMenuItem>
                  <DropdownMenuItem
                    v-if="canUpdatePersonnel && !row.isActivated"
                    :disabled="!row.email"
                    @click="
                      openPersonnelActivation({
                        mode: 'single',
                        profileId: row.personnelProfileId,
                        employeeNo: row.employeeNo,
                        email: row.email,
                      })
                    "
                  >
                    单独发送激活码
                  </DropdownMenuItem>
                  <template v-if="canUpdateTeacher">
                    <DropdownMenuItem @click="openTeacherEdit(row)">编辑教师档案</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem @click="openStatus(row, 'teacher')">
                      修改在职状态
                    </DropdownMenuItem>
                  </template>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </template>
        </DataTable>
      </TabsContent>
    </Tabs>

    <!-- 新建工作人员 -->
    <Dialog v-model:open="personnelCreateOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建工作人员档案</DialogTitle>
          <DialogDescription>先选择账号，再指定正式组织归属（院系或专业）。</DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <Label>绑定账号</Label>
            <UserPicker v-model="personnelCreateUser" :disabled="submitting" />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>正式组织归属</Label>
            <Select
              :model-value="personnelCreateForm.primaryOrganizationUnitId"
              @update:model-value="
                personnelCreateForm.primaryOrganizationUnitId = String($event ?? '')
              "
            >
              <SelectTrigger class="w-full">
                <SelectValue placeholder="请选择院系或专业" />
              </SelectTrigger>
              <SelectContent class="max-h-64">
                <SelectItem
                  v-for="option in staffOrganizationOptions"
                  :key="option.id"
                  :value="option.id"
                >
                  {{ option.path }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label for="employee-no">工号（可选）</Label>
              <Input
                id="employee-no"
                :model-value="personnelCreateForm.employeeNo"
                @update:model-value="personnelCreateForm.employeeNo = String($event)"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for="position-name">岗位（可选）</Label>
              <Input
                id="position-name"
                :model-value="personnelCreateForm.positionName"
                placeholder="例如教务干事"
                @update:model-value="personnelCreateForm.positionName = String($event)"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="personnelCreateOpen = false">
            取消
          </Button>
          <Button :disabled="submitting" @click="submitPersonnelCreate">创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 编辑工作人员 -->
    <Dialog v-model:open="personnelEditOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>编辑工作人员档案</DialogTitle>
          <DialogDescription>{{ personnelEditTarget?.realName }}</DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <Label for="edit-employee-no">工号</Label>
            <Input
              id="edit-employee-no"
              :model-value="personnelEditForm.employeeNo"
              placeholder="留空表示清空工号"
              @update:model-value="personnelEditForm.employeeNo = String($event)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="edit-position-name">岗位</Label>
            <Input
              id="edit-position-name"
              :model-value="personnelEditForm.positionName"
              @update:model-value="personnelEditForm.positionName = String($event)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label>正式组织归属</Label>
            <Select
              :model-value="personnelEditForm.primaryOrganizationUnitId"
              @update:model-value="
                personnelEditForm.primaryOrganizationUnitId = String($event ?? '')
              "
            >
              <SelectTrigger class="w-full">
                <SelectValue placeholder="请选择院系或专业" />
              </SelectTrigger>
              <SelectContent class="max-h-64">
                <SelectItem
                  v-for="option in staffOrganizationOptions"
                  :key="option.id"
                  :value="option.id"
                >
                  {{ option.path }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="personnelEditOpen = false">
            取消
          </Button>
          <Button :disabled="submitting" @click="submitPersonnelEdit">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 任职状态 -->
    <Dialog v-model:open="statusOpen">
      <DialogContent class="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>修改任职状态</DialogTitle>
          <DialogDescription>{{ statusTargetName }}</DialogDescription>
        </DialogHeader>

        <Select :model-value="nextStatus" @update:model-value="handleNextStatus">
          <SelectTrigger class="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="item in EMPLOYMENT_STATUS_OPTIONS"
              :key="item.value"
              :value="item.value"
            >
              {{ item.label }}
            </SelectItem>
          </SelectContent>
        </Select>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="statusOpen = false">取消</Button>
          <Button :disabled="submitting" @click="submitStatus">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 新增教师身份 -->
    <Dialog v-model:open="teacherCreateOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新增教师身份</DialogTitle>
          <DialogDescription>
            教师身份挂在工作人员档案下，请先选择一名尚未具备教师身份的工作人员。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <Label>工作人员</Label>
            <div class="flex gap-2">
              <Input
                :model-value="candidateKeyword"
                placeholder="搜索姓名或工号"
                @update:model-value="candidateKeyword = String($event)"
                @keyup.enter="searchCandidates"
              />
              <Button variant="outline" :disabled="candidateLoading" @click="searchCandidates">
                搜索
              </Button>
            </div>
            <div v-if="selectedCandidate" class="rounded-md border bg-muted/40 px-3 py-2 text-sm">
              <p class="font-medium">{{ selectedCandidate.realName }}</p>
              <p class="text-xs text-muted-foreground">
                {{ selectedCandidate.organizationName }} ·
                {{ orPlaceholder(selectedCandidate.employeeNo) }}
              </p>
            </div>
            <ul v-else class="flex max-h-40 flex-col gap-1 overflow-y-auto">
              <li v-for="item in teacherCandidates" :key="item.id">
                <button
                  type="button"
                  class="flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent"
                  @click="chooseCandidate(item)"
                >
                  <span class="font-medium">{{ item.realName }}</span>
                  <span class="text-xs text-muted-foreground">
                    {{ orPlaceholder(item.employeeNo) }}
                  </span>
                </button>
              </li>
              <li
                v-if="!candidateLoading && teacherCandidates.length === 0"
                class="text-xs text-muted-foreground"
              >
                没有可选的工作人员（可能都已是教师）。
              </li>
            </ul>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label for="teacher-no">教师编号</Label>
              <Input
                id="teacher-no"
                :model-value="teacherCreateForm.teacherNo"
                @update:model-value="teacherCreateForm.teacherNo = String($event)"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for="teacher-title">职称（可选）</Label>
              <Input
                id="teacher-title"
                :model-value="teacherCreateForm.title"
                placeholder="例如副教授"
                @update:model-value="teacherCreateForm.title = String($event)"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="teacherCreateOpen = false">
            取消
          </Button>
          <Button :disabled="submitting" @click="submitTeacherCreate">创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 编辑教师 -->
    <Dialog v-model:open="teacherEditOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>编辑教师档案</DialogTitle>
          <DialogDescription>{{ teacherEditTarget?.realName }}</DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <Label for="edit-teacher-no">教师编号</Label>
            <Input
              id="edit-teacher-no"
              :model-value="teacherEditForm.teacherNo"
              @update:model-value="teacherEditForm.teacherNo = String($event)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="edit-teacher-title">职称</Label>
            <Input
              id="edit-teacher-title"
              :model-value="teacherEditForm.title"
              @update:model-value="teacherEditForm.title = String($event)"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="teacherEditOpen = false">
            取消
          </Button>
          <Button :disabled="submitting" @click="submitTeacherEdit">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 工作人员详情 -->
    <Sheet v-model:open="detailOpen">
      <SheetContent class="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{{ detailTitle }}</SheetTitle>
          <SheetDescription>档案、账号摘要与教师身份信息。</SheetDescription>
        </SheetHeader>

        <div class="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
          <div v-if="detailLoading" class="flex flex-col gap-2">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-4 w-2/3" />
            <Skeleton class="h-20 w-full" />
          </div>

          <p v-else-if="detailError" class="text-sm text-destructive">{{ detailError }}</p>

          <template v-else-if="personnelDetail">
            <dl class="grid grid-cols-3 gap-y-2 text-sm">
              <dt class="text-muted-foreground">姓名</dt>
              <dd class="col-span-2 font-medium">{{ personnelDetail.account.realName }}</dd>
              <dt class="text-muted-foreground">邮箱</dt>
              <dd class="col-span-2 break-all">{{ personnelDetail.account.email }}</dd>
              <dt class="text-muted-foreground">工号</dt>
              <dd class="col-span-2 font-mono text-xs">
                {{ orPlaceholder(personnelDetail.employeeNo) }}
              </dd>
              <dt class="text-muted-foreground">岗位</dt>
              <dd class="col-span-2">{{ orPlaceholder(personnelDetail.positionName) }}</dd>
              <dt class="text-muted-foreground">组织归属</dt>
              <dd class="col-span-2">{{ personnelDetail.organization.name }}</dd>
              <dt class="text-muted-foreground">任职状态</dt>
              <dd class="col-span-2">
                <StatusBadge
                  :label="EMPLOYMENT_STATUS_LABEL[personnelDetail.status]"
                  :tone="EMPLOYMENT_STATUS_TONE[personnelDetail.status]"
                  size="sm"
                />
              </dd>
              <dt class="text-muted-foreground">最近更新</dt>
              <dd class="col-span-2">{{ formatDateTime(personnelDetail.updatedAt) }}</dd>
            </dl>

            <div class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">教师身份</h3>
              <div v-if="personnelDetail.teacherProfile" class="rounded-md border p-2.5 text-sm">
                <p>教师编号：{{ personnelDetail.teacherProfile.teacherNo }}</p>
                <p class="text-muted-foreground">
                  职称：{{ orPlaceholder(personnelDetail.teacherProfile.title) }}
                </p>
              </div>
              <p v-else class="text-sm text-muted-foreground">
                尚未创建教师身份，可在操作中「提升为教师」。
              </p>
            </div>
          </template>
        </div>
      </SheetContent>
    </Sheet>

    <Dialog v-model:open="personnelEmailOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>修正教职工邮箱</DialogTitle>
          <DialogDescription>
            {{ personnelEmailTarget?.realName }}（{{
              personnelEmailTarget?.employeeNo
            }}）尚未激活，可更新邮箱后发送激活码。
          </DialogDescription>
        </DialogHeader>
        <div class="flex flex-col gap-1.5">
          <Label for="personnel-activation-email">邮箱</Label>
          <Input
            id="personnel-activation-email"
            v-model="personnelEmailValue"
            type="email"
            autocomplete="email"
            placeholder="请输入本人可收信的邮箱"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" @click="personnelEmailOpen = false">取消</Button>
          <Button @click="savePersonnelEmail">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <MailBatchSendDialog
      ref="activationDialog"
      v-model:open="activationOpen"
      :title="activationTarget.mode === 'single' ? '发送激活码' : '批量发送激活码'"
      :description="activationDescription"
      :sending="activationSending"
      :result="activationResult"
      :cooldown="20"
      :send-label="activationTarget.mode === 'single' ? '发送激活码' : '开始发送'"
      success-title="发送完成"
      resend-label="重新发送"
      wait-label="__SECONDS__ 秒后重发"
      done-label="关闭"
      @send="handleSendPersonnelActivations"
    />
  </BasicPage>
</template>
