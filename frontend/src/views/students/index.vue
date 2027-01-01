<script setup lang="ts">
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { BasicPage } from '@/components/global-layout'
/**
 * 学生档案 /students
 *
 * 覆盖 Phase 1 的全部写操作：
 * - 新建档案（必须绑定已存在的账号，可暂不分班）
 * - 修改学号与入学年份
 * - 首次分班 / 转班（共用 /transfer，写分班历史）
 * - 修改学籍状态
 */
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
  DropdownMenuGroup,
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
import { Textarea } from '@/components/ui/textarea'
import { useListQuery } from '@/composables/use-list-query'
import { useOrganizationOptions } from '@/composables/use-organization-options'
import { useSubmitAction } from '@/composables/use-submit-action'
import {
  ENROLLMENT_STATUS_LABEL,
  ENROLLMENT_STATUS_OPTIONS,
  ENROLLMENT_STATUS_TONE,
  USER_STATUS_LABEL,
  USER_STATUS_TONE,
} from '@/constants/rbac-labels'
import { formatDateTime, orPlaceholder } from '@/lib/format'
import * as studentsApi from '@/services/api/students.api'
import type {
  EnrollmentStatus,
  StudentListQuery,
  StudentProfileDetail,
  StudentProfileItem,
} from '@/services/types/rbac.type'
import type { UserAccountItem } from '@/services/types/rbac.type'
import {
  firstIssueMessage,
  studentCreateSchema,
  studentEditSchema,
  studentTransferSchema,
  toOptionalText,
  toYearOrNull,
} from '@/validators/rbac.schema'
import {
  ArrowLeftIcon,
  Building2Icon,
  ChevronRightIcon,
  ListChecksIcon,
  MailIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SearchIcon,
  UploadIcon,
  XIcon,
} from '@lucide/vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import ImportWorkbench from '../_shared/import-workbench.vue'
import UserPicker from '../_shared/user-picker.vue'

type StudentFilters = Omit<StudentListQuery, 'page' | 'pageSize'>

// ——————————————————————————————————————————————
// 列表
// ——————————————————————————————————————————————

const keyword = ref('')
const statusFilter = ref('ALL')
const selectedClassId = ref('')
const classSearch = ref('')
const selectedDepartmentId = ref('')
const selectedMajorId = ref('')
const gradeYearFilter = ref('ALL')
const organizationPickerScrollPosition = ref(0)
const classPickerScrollPosition = ref(0)
/** 后端只提供 unassignedOnly，因此这里只能区分「全部」与「只看未分班」 */
const assignFilter = ref<'ALL' | 'UNASSIGNED' | 'UNBOUND'>('ALL')

const {
  classOptions,
  loading: classOptionsLoading,
  error: classOptionsError,
  reload: reloadClassOptions,
  refreshing: classOptionsRefreshing,
  refresh: refreshClassOptions,
} = useOrganizationOptions()
const { submitting, submit } = useSubmitAction()
const route = useRoute()
const router = useRouter()

const selectedClass = computed(
  () => classOptions.value.find((item) => item.id === selectedClassId.value) ?? null,
)
interface ClassScopeOption {
  id: string
  name: string
  type: 'DEPARTMENT' | 'MAJOR'
  path: string
  departmentId: string | null
}

const classScopeOptions = computed(() => {
  const options = new Map<string, ClassScopeOption>()

  for (const item of classOptions.value) {
    const department = item.ancestors.find((ancestor) => ancestor.type === 'DEPARTMENT')

    item.ancestors.forEach((ancestor, index) => {
      if (ancestor.type !== 'DEPARTMENT' && ancestor.type !== 'MAJOR') return

      options.set(ancestor.id, {
        id: ancestor.id,
        name: ancestor.name,
        type: ancestor.type,
        path: item.ancestors
          .slice(0, index + 1)
          .map((pathNode) => pathNode.name)
          .join(' / '),
        departmentId: ancestor.type === 'DEPARTMENT' ? ancestor.id : (department?.id ?? null),
      })
    })
  }

  return [...options.values()]
})
const departmentOptions = computed(() =>
  classScopeOptions.value.filter((item) => item.type === 'DEPARTMENT'),
)
const majorOptions = computed(() =>
  classScopeOptions.value.filter(
    (item) =>
      item.type === 'MAJOR' &&
      (!selectedDepartmentId.value || item.departmentId === selectedDepartmentId.value),
  ),
)
const selectedDepartment = computed(
  () => departmentOptions.value.find((item) => item.id === selectedDepartmentId.value) ?? null,
)
const selectedMajor = computed(
  () => majorOptions.value.find((item) => item.id === selectedMajorId.value) ?? null,
)
const needsDepartmentSelection = computed(
  () => departmentOptions.value.length > 0 && !selectedDepartmentId.value,
)
const needsMajorSelection = computed(
  () =>
    departmentOptions.value.length === 0 && majorOptions.value.length > 1 && !selectedMajorId.value,
)
const classBrowserTitle = computed(() => {
  if (needsDepartmentSelection.value) return '先选择学院'
  if (needsMajorSelection.value) return '先选择专业'

  return '按届别筛选班级'
})
const classBrowserDescription = computed(() => {
  if (needsDepartmentSelection.value) return '先进入学院，再按专业和届别缩小班级范围。'
  if (needsMajorSelection.value) return '先进入授权专业，再按届别筛选班级。'

  return selectedDepartment.value
    ? `正在查看 ${selectedDepartment.value.name} 下的班级，可继续按专业、届别或班级名筛选。`
    : '可按届别或班级名称筛选，再进入班级查看学生。'
})
const visibleDepartmentOptions = computed(() => {
  const normalized = classSearch.value.trim().toLocaleLowerCase()

  if (!normalized) return departmentOptions.value

  return departmentOptions.value.filter((item) =>
    `${item.name} ${item.path}`.toLocaleLowerCase().includes(normalized),
  )
})
const visibleMajorOptions = computed(() => {
  const normalized = classSearch.value.trim().toLocaleLowerCase()

  if (!normalized) return majorOptions.value

  return majorOptions.value.filter((item) =>
    `${item.name} ${item.path}`.toLocaleLowerCase().includes(normalized),
  )
})
const classesInScope = computed(() =>
  classOptions.value.filter((item) => {
    const departmentMatches =
      !selectedDepartmentId.value ||
      item.ancestors.some(
        (ancestor) => ancestor.type === 'DEPARTMENT' && ancestor.id === selectedDepartmentId.value,
      )
    const majorMatches =
      !selectedMajorId.value ||
      item.ancestors.some(
        (ancestor) => ancestor.type === 'MAJOR' && ancestor.id === selectedMajorId.value,
      )

    return departmentMatches && majorMatches
  }),
)
const cohortOptions = computed(() => {
  const years = [
    ...new Set(
      classesInScope.value.flatMap((item) => (item.gradeYear === null ? [] : [item.gradeYear])),
    ),
  ]

  // oxlint-disable-next-line unicorn/no-array-sort -- Vue's configured lib target lacks ES2023 toSorted.
  return years.sort((left, right) => right - left)
})
const visibleClassOptions = computed(() => {
  const normalized = classSearch.value.trim().toLocaleLowerCase()

  return classesInScope.value.filter((item) => {
    const matchesYear =
      gradeYearFilter.value === 'ALL' ||
      (gradeYearFilter.value === 'UNSET'
        ? item.gradeYear === null
        : String(item.gradeYear) === gradeYearFilter.value)

    return (
      matchesYear &&
      (!normalized || `${item.name} ${item.path}`.toLocaleLowerCase().includes(normalized))
    )
  })
})

function classCountInScope(scopeId: string): number {
  return classOptions.value.filter((item) =>
    item.ancestors.some((ancestor) => ancestor.id === scopeId),
  ).length
}

function scrollToPosition(top: number): void {
  const scrollingElement = document.scrollingElement

  if (scrollingElement) scrollingElement.scrollTop = top
  else window.scrollTo(0, top)
}

async function selectDepartment(departmentId: string): Promise<void> {
  organizationPickerScrollPosition.value = window.scrollY
  selectedDepartmentId.value = departmentId
  selectedMajorId.value = ''
  gradeYearFilter.value = 'ALL'
  classSearch.value = ''
  await nextTick()
  scrollToPosition(0)
}

function filterByMajor(majorId: string): void {
  selectedMajorId.value = majorId === 'ALL' ? '' : majorId
  gradeYearFilter.value = 'ALL'
  classSearch.value = ''
}

async function selectMajor(majorId: string): Promise<void> {
  organizationPickerScrollPosition.value = window.scrollY
  filterByMajor(majorId)
  await nextTick()
  scrollToPosition(0)
}

async function returnToOrganizations(): Promise<void> {
  selectedDepartmentId.value = ''
  selectedMajorId.value = ''
  gradeYearFilter.value = 'ALL'
  classSearch.value = ''
  await nextTick()
  scrollToPosition(organizationPickerScrollPosition.value)
}

async function returnToMajorPicker(): Promise<void> {
  selectedMajorId.value = ''
  gradeYearFilter.value = 'ALL'
  classSearch.value = ''
  await nextTick()
  scrollToPosition(organizationPickerScrollPosition.value)
}

const filters = (): StudentFilters => ({
  classId: selectedClassId.value || undefined,
  keyword: keyword.value.trim() || undefined,
  enrollmentStatus:
    statusFilter.value === 'ALL' ? undefined : (statusFilter.value as EnrollmentStatus),
  unassignedOnly: assignFilter.value === 'UNASSIGNED' ? true : undefined,
  unboundOnly: assignFilter.value === 'UNBOUND' ? true : undefined,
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
} = useListQuery<StudentProfileItem, StudentFilters>({
  fetcher: (params) => studentsApi.listStudents(params),
  filters,
  immediate: false,
})

watch(
  [() => route.query.classId, classOptionsLoading, classOptions],
  ([routeClassId, optionsLoading, options]) => {
    const id = typeof routeClassId === 'string' ? routeClassId : ''

    if (!id) {
      selectedClassId.value = ''
      return
    }

    if (optionsLoading) return

    if (options.some((item) => item.id === id)) {
      if (selectedClassId.value !== id) {
        selectedClassId.value = id
        void search()
      }

      return
    }

    selectedClassId.value = ''
    const nextQuery = { ...route.query }
    delete nextQuery.classId
    void router.replace({ query: nextQuery })
  },
  { immediate: true },
)

async function selectClass(classId: string): Promise<void> {
  if (!classOptions.value.some((item) => item.id === classId)) return

  classPickerScrollPosition.value = window.scrollY
  selectedClassId.value = classId
  keyword.value = ''
  statusFilter.value = 'ALL'
  assignFilter.value = 'ALL'
  clearSelection()
  selectionMode.value = false
  await router.replace({ query: { ...route.query, classId } })
  await nextTick()
  scrollToPosition(0)
  void search()
}

async function returnToClasses(): Promise<void> {
  selectedClassId.value = ''
  clearSelection()
  selectionMode.value = false
  const nextQuery = { ...route.query }
  delete nextQuery.classId
  await router.replace({ query: nextQuery })
  await nextTick()
  scrollToPosition(classPickerScrollPosition.value)
}

function reloadSelectedClass(): void {
  if (selectedClassId.value) void reload()
}

const columns: DataTableColumn[] = [
  { key: 'studentNo', title: '学号', width: '15%' },
  { key: 'realName', title: '姓名', width: '10%' },
  { key: 'className', title: '班级', width: '17%' },
  { key: 'majorName', title: '专业', width: '20%', hideOnMobile: true },
  { key: 'enrollmentYear', title: '入学年份', width: '10%', align: 'center', hideOnMobile: true },
  { key: 'enrollmentStatus', title: '学籍状态', width: '11%', align: 'center' },
  { key: 'accountStatus', title: '账号状态', width: '11%', align: 'center', hideOnMobile: true },
  { key: 'actions', title: '操作', width: '6%', align: 'center' },
]

function handleClearKeyword(): void {
  keyword.value = ''
  clearSelection()
  void search()
}

function handleSearch(): void {
  clearSelection()
  void search()
}

function handleStatusChange(value: unknown): void {
  statusFilter.value = String(value ?? 'ALL')
  clearSelection()
  void search()
}

function handleAssignChange(value: unknown): void {
  assignFilter.value = String(value ?? 'ALL') as typeof assignFilter.value
  clearSelection()
  void search()
}

function handleReset(): void {
  keyword.value = ''
  statusFilter.value = 'ALL'
  assignFilter.value = 'ALL'
  clearSelection()
  void search()
}

// ——————————————————————————————————————————————
// 多选与激活码发送目标
// ——————————————————————————————————————————————

const selectedKeys = ref<string[]>([])
const selectionMode = ref(false)
const selectedCount = computed(() => selectedKeys.value.length)

/** 只有尚未激活且登记了邮箱的学生才可勾选发送 */
function isRowSelectable(row: StudentProfileItem): boolean {
  return !row.isBound && Boolean(row.email)
}

function handleSelectionChange(keys: (string | number)[]): void {
  selectedKeys.value = keys.map(String)
}

function clearSelection(): void {
  selectedKeys.value = []
}

/** 批量选择模式：同一按钮进入/退出，退出时清空已选项并隐藏选择框 */
function toggleSelectionMode(): void {
  if (selectionMode.value) {
    selectionMode.value = false
    clearSelection()
    return
  }

  clearSelection()
  selectionMode.value = true
}

// ——————————————————————————————————————————————
// 详情
// ——————————————————————————————————————————————

const detailOpen = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const detail = ref<StudentProfileDetail | null>(null)

async function openDetail(row: StudentProfileItem): Promise<void> {
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = ''
  detail.value = null

  try {
    detail.value = await studentsApi.getStudent(row.id)
  } catch (rawError) {
    detailError.value = rawError instanceof Error ? rawError.message : '加载学生详情失败'
  } finally {
    detailLoading.value = false
  }
}

// ——————————————————————————————————————————————
// 新建
// ——————————————————————————————————————————————

const createOpen = ref(false)
const selectedUser = ref<UserAccountItem | null>(null)
const createForm = ref({
  studentNo: '',
  name: '',
  email: '',
  bindingCode: '',
  classId: '',
  enrollmentYear: '',
})

/** 创建或重置后展示的一次性绑定码明文 */
const bindingCodeDialog = ref(false)
const bindingCodeValue = ref('')
const bindingCodeTarget = ref('')

function openCreate(): void {
  selectedUser.value = null
  createForm.value = {
    studentNo: '',
    name: '',
    email: '',
    bindingCode: '',
    classId: selectedClassId.value,
    enrollmentYear: '',
  }
  createOpen.value = true
}

function showBindingCode(result: { studentNo: string; bindingCode: string }): void {
  bindingCodeTarget.value = result.studentNo
  bindingCodeValue.value = result.bindingCode
  bindingCodeDialog.value = true
}

async function submitCreate(): Promise<void> {
  const parsed = studentCreateSchema.safeParse({
    userId: selectedUser.value?.id ?? '',
    ...createForm.value,
  })

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  const result = await studentsApi
    .createStudent({
      userId: selectedUser.value?.id ?? null,
      studentNo: parsed.data.studentNo,
      name: parsed.data.name,
      email: parsed.data.email,
      // 留空时由服务端自动生成
      bindingCode: toOptionalText(parsed.data.bindingCode) ?? null,
      classId: toOptionalText(parsed.data.classId) ?? null,
      enrollmentYear: toYearOrNull(parsed.data.enrollmentYear),
    })
    .catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : '创建失败')

      return null
    })

  if (!result) return

  createOpen.value = false
  createForm.value = {
    studentNo: '',
    name: '',
    email: '',
    bindingCode: '',
    classId: '',
    enrollmentYear: '',
  }
  reloadSelectedClass()
  showBindingCode(result)
}

/** 未绑定学生的绑定码重置；旧码立即失效 */
async function handleResetBindingCode(row: StudentProfileItem): Promise<void> {
  try {
    const result = await studentsApi.resetStudentBindingCode(row.id)

    toast.success('绑定码已重置')
    reloadSelectedClass()
    showBindingCode(result)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '重置失败')
  }
}

// ——————————————————————————————————————————————
// 花名册页面级导入（?view=import）
// ——————————————————————————————————————————————

const isImportView = computed(() => route.query.view === 'import')

function openImportView(): void {
  void router.push({ query: { ...route.query, view: 'import' } })
}

function exitImportView(): void {
  const nextQuery = { ...route.query }
  delete nextQuery.view
  void router.push({ query: nextQuery })
}

function sendImportedActivations(): void {
  exitImportView()
  openActivationDialog()
}

// ——————————————————————————————————————————————
// 批量发送激活码（全站通用邮件动效）
// ——————————————————————————————————————————————

type ActivationTarget =
  | { mode: 'all' }
  | { mode: 'class'; classId: string; className: string }
  | { mode: 'selected'; profileIds: string[] }
  | { mode: 'single'; profileId: string; studentNo: string; email: string | null }

const activationDialog = shallowRef<InstanceType<typeof MailBatchSendDialog> | null>(null)
const activationOpen = shallowRef(false)
const activationSending = shallowRef(false)
const activationTarget = ref<ActivationTarget>({ mode: 'all' })
const activationResult = shallowRef<{
  total: number
  sent: number
  failed: number
  errors?: Array<{ studentNo: string; reason: string }>
} | null>(null)

const activationTitle = computed(() =>
  activationTarget.value.mode === 'single' ? '发送激活码' : '批量发送激活码',
)

const activationDescription = computed(() => {
  const target = activationTarget.value

  if (target.mode === 'single') {
    return `将向 ${target.studentNo}（${target.email ?? '未填写邮箱'}）发送新的激活码；此前已发送过的账号会重新生成并覆盖原激活码。`
  }

  if (target.mode === 'class') {
    return `将向「${target.className}」班级内全部未激活学生发送激活码；此前已发送过的账号会重新生成并覆盖原激活码。`
  }

  if (target.mode === 'selected') {
    return `将向已选中的 ${target.profileIds.length} 个未激活学生发送激活码；此前已发送过的账号会重新生成并覆盖原激活码。`
  }

  return '将向授权范围内全部未激活学生发送激活码；此前已发送过的账号会重新生成并覆盖原激活码。'
})

const activationSendLabel = computed(() =>
  activationTarget.value.mode === 'single' ? '发送激活码' : '开始发送',
)

function openActivationDialog(): void {
  activationTarget.value = selectedClass.value
    ? {
        mode: 'class',
        classId: selectedClass.value.id,
        className: selectedClass.value.name,
      }
    : { mode: 'all' }
  activationResult.value = null
  activationOpen.value = true
}

function openSelectedActivationDialog(): void {
  if (selectedCount.value === 0) return

  activationTarget.value = { mode: 'selected', profileIds: [...selectedKeys.value] }
  activationResult.value = null
  activationOpen.value = true
}

function openSingleActivation(row: StudentProfileItem): void {
  if (row.isBound) return

  activationTarget.value = {
    mode: 'single',
    profileId: row.id,
    studentNo: row.studentNo,
    email: row.email,
  }
  activationResult.value = null
  activationOpen.value = true
}

async function handleSendActivations(): Promise<void> {
  const target = activationTarget.value
  activationSending.value = true

  try {
    const result =
      target.mode === 'single'
        ? await studentsApi.sendStudentActivation(target.profileId)
        : await studentsApi.sendStudentActivations(
            target.mode === 'selected'
              ? { profileIds: target.profileIds }
              : target.mode === 'class'
                ? { classIds: [target.classId] }
                : {},
          )

    activationResult.value = result

    const firstError = result.errors?.[0]
    const summary = `已发送 ${result.sent} 封，失败 ${result.failed} 封${firstError ? `（${firstError.studentNo}：${firstError.reason}）` : ''}`

    if (result.failed > 0) toast.warning(summary)
    else toast.success(summary)

    if (target.mode === 'selected') {
      clearSelection()
    } else if (target.mode === 'single') {
      selectedKeys.value = selectedKeys.value.filter((id) => id !== target.profileId)
    }

    reloadSelectedClass()
  } catch (error) {
    activationDialog.value?.markFailed()
    toast.error(error instanceof Error ? error.message : '发送失败')
  } finally {
    activationSending.value = false
  }
}

const emailOpen = ref(false)
const emailTarget = ref<StudentProfileItem | null>(null)
const emailValue = ref('')

function openEmail(row: StudentProfileItem): void {
  emailTarget.value = row
  emailValue.value = row.email ?? ''
  emailOpen.value = true
}

async function submitEmail(): Promise<void> {
  if (!emailTarget.value) return

  try {
    await studentsApi.correctStudentEmail(emailTarget.value.id, emailValue.value)
    toast.success('档案邮箱已修正，请重新发送激活码')
    emailOpen.value = false
    reloadSelectedClass()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '修改失败')
  }
}

async function copyBindingCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(bindingCodeValue.value)
    toast.success('绑定码已复制')
  } catch {
    toast.error('复制失败，请手动选择')
  }
}

// ——————————————————————————————————————————————
// 编辑
// ——————————————————————————————————————————————

const editOpen = ref(false)
const editTarget = ref<StudentProfileItem | null>(null)
const editForm = ref({ studentNo: '', enrollmentYear: '' })

function openEdit(row: StudentProfileItem): void {
  editTarget.value = row
  editForm.value = {
    studentNo: row.studentNo,
    enrollmentYear: row.enrollmentYear ? String(row.enrollmentYear) : '',
  }
  editOpen.value = true
}

async function submitEdit(): Promise<void> {
  const target = editTarget.value

  if (!target) return

  const parsed = studentEditSchema.safeParse(editForm.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      studentsApi.updateStudent(target.id, {
        studentNo: parsed.data.studentNo,
        enrollmentYear: toYearOrNull(parsed.data.enrollmentYear),
      }),
    {
      success: '学生档案已更新',
      onSuccess: () => {
        editOpen.value = false
        reloadSelectedClass()
      },
    },
  )
}

// ——————————————————————————————————————————————
// 分班 / 转班
// ——————————————————————————————————————————————

const transferOpen = ref(false)
const transferTarget = ref<StudentProfileItem | null>(null)
const transferForm = ref({ targetClassId: '', reason: '' })

/** 目标班级候选：排除当前班级 */
const transferClassOptions = computed(() =>
  classOptions.value.filter((item) => item.id !== transferTarget.value?.classId),
)

function openTransfer(row: StudentProfileItem): void {
  transferTarget.value = row
  transferForm.value = { targetClassId: '', reason: '' }
  transferOpen.value = true
}

async function submitTransfer(): Promise<void> {
  const target = transferTarget.value

  if (!target) return

  const parsed = studentTransferSchema.safeParse(transferForm.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  await submit(
    () =>
      studentsApi.transferStudent(target.id, {
        targetClassId: parsed.data.targetClassId,
        reason: parsed.data.reason,
      }),
    {
      success: target.classId ? '转班成功' : '分班成功',
      onSuccess: () => {
        transferOpen.value = false
        reloadSelectedClass()
      },
    },
  )
}

// ——————————————————————————————————————————————
// 学籍状态
// ——————————————————————————————————————————————

const statusOpen = ref(false)
const statusTarget = ref<StudentProfileItem | null>(null)
const nextStatus = ref<EnrollmentStatus>('ACTIVE')

function openStatus(row: StudentProfileItem): void {
  statusTarget.value = row
  nextStatus.value = row.enrollmentStatus
  statusOpen.value = true
}

function handleNextStatus(value: unknown): void {
  nextStatus.value = String(value) as EnrollmentStatus
}

async function submitStatus(): Promise<void> {
  const target = statusTarget.value

  if (!target) return

  await submit(() => studentsApi.updateStudentStatus(target.id, nextStatus.value), {
    success: '学籍状态已更新',
    onSuccess: () => {
      statusOpen.value = false
      reloadSelectedClass()
    },
  })
}
</script>

<template>
  <ImportWorkbench
    v-if="isImportView"
    type="STUDENT_ROSTER"
    @back="exitImportView"
    @completed="reloadSelectedClass"
  >
    <template #result-actions>
      <Button variant="secondary" @click="sendImportedActivations">
        <MailIcon data-icon="inline-start" />
        批量发送激活码
      </Button>
    </template>
  </ImportWorkbench>

  <BasicPage
    v-else
    title="学生档案"
    description="维护学生学号、班级归属与学籍状态，分班与转班均保留历史。"
  >
    <template #actions>
      <RefreshButton
        v-if="selectedClass"
        :disabled="loading"
        :loading="refreshing"
        @click="refresh"
      />
      <RefreshButton
        v-else
        :disabled="classOptionsLoading"
        :loading="classOptionsRefreshing"
        @click="refreshClassOptions"
      />
      <Button
        v-if="selectedClass"
        :variant="selectionMode ? 'secondary' : 'outline'"
        :disabled="loading"
        :aria-pressed="selectionMode"
        @click="toggleSelectionMode"
      >
        <ListChecksIcon data-icon="inline-start" />
        {{ selectionMode ? '退出批量选择' : '批量选择' }}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" :disabled="loading" aria-label="更多操作" title="更多操作">
            <MoreHorizontalIcon data-icon="inline-start" />
            更多操作
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-44">
          <DropdownMenuGroup>
            <DropdownMenuItem :disabled="loading" @click="openImportView">
              <UploadIcon data-icon="inline-start" />
              导入花名册
            </DropdownMenuItem>
            <DropdownMenuItem
              v-if="selectedClass"
              :disabled="loading"
              @click="openActivationDialog"
            >
              <MailIcon data-icon="inline-start" />
              批量发送激活码
            </DropdownMenuItem>
            <DropdownMenuItem v-if="selectedClass" :disabled="loading" @click="openCreate">
              <PlusIcon data-icon="inline-start" />
              新建学生档案
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>

    <section v-if="!selectedClass" class="space-y-4" aria-labelledby="class-browser-title">
      <header
        class="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h2 id="class-browser-title" class="text-base font-semibold tracking-tight">
            {{ classBrowserTitle }}
          </h2>
          <p class="mt-1 text-sm text-muted-foreground">{{ classBrowserDescription }}</p>
        </div>
        <div class="relative w-full sm:max-w-xs">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            v-model="classSearch"
            class="pl-9"
            :placeholder="
              needsDepartmentSelection ? '搜索学院' : needsMajorSelection ? '搜索专业' : '搜索班级'
            "
            :aria-label="
              needsDepartmentSelection ? '搜索学院' : needsMajorSelection ? '搜索专业' : '搜索班级'
            "
          />
        </div>
      </header>

      <div
        v-if="classOptionsLoading"
        class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        aria-busy="true"
      >
        <div v-for="index in 6" :key="index" class="rounded-xl border bg-card p-4">
          <Skeleton class="size-9 rounded-lg" />
          <Skeleton class="mt-4 h-4 w-32" />
          <Skeleton class="mt-2 h-3 w-full" />
          <Skeleton class="mt-5 h-3 w-20" />
        </div>
      </div>

      <div
        v-else-if="classOptionsError"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive"
        role="alert"
      >
        <span>加载授权班级失败：{{ classOptionsError }}</span>
        <Button variant="outline" size="sm" @click="reloadClassOptions">重试</Button>
      </div>

      <div
        v-else-if="classOptions.length === 0"
        class="rounded-xl border border-dashed bg-muted/20 px-5 py-12 text-center"
      >
        <Building2Icon class="mx-auto size-8 text-muted-foreground/60" />
        <p class="mt-3 text-sm font-medium">当前授权范围内没有可管理的班级</p>
        <p class="mt-1 text-xs text-muted-foreground">请联系上级管理员检查组织范围与班级状态。</p>
      </div>

      <div v-else-if="needsDepartmentSelection" class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <button
          v-for="item in visibleDepartmentOptions"
          :key="item.id"
          type="button"
          class="group flex min-h-32 w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-sm transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @click="selectDepartment(item.id)"
        >
          <span
            class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary"
          >
            <Building2Icon class="size-5" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-semibold">{{ item.name }}</span>
            <span class="mt-1.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
              {{ item.path }}
            </span>
            <span class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">
              {{ classCountInScope(item.id) }} 个班级
              <ChevronRightIcon class="size-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </span>
        </button>
        <div
          v-if="visibleDepartmentOptions.length === 0"
          class="col-span-full rounded-xl border border-dashed px-5 py-12 text-center text-sm text-muted-foreground"
        >
          没有匹配的学院，请调整搜索内容。
        </div>
      </div>

      <div v-else-if="needsMajorSelection" class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <button
          v-for="item in visibleMajorOptions"
          :key="item.id"
          type="button"
          class="group flex min-h-32 w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-sm transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @click="selectMajor(item.id)"
        >
          <span
            class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary"
          >
            <Building2Icon class="size-5" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-semibold">{{ item.name }}</span>
            <span class="mt-1.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
              {{ item.path }}
            </span>
            <span class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">
              {{ classCountInScope(item.id) }} 个班级
              <ChevronRightIcon class="size-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </span>
        </button>
        <div
          v-if="visibleMajorOptions.length === 0"
          class="col-span-full rounded-xl border border-dashed px-5 py-12 text-center text-sm text-muted-foreground"
        >
          没有匹配的专业，请调整搜索内容。
        </div>
      </div>

      <div v-else class="space-y-4">
        <div class="flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-center">
          <Button
            v-if="selectedDepartment || (majorOptions.length > 1 && selectedMajor)"
            variant="ghost"
            size="sm"
            class="justify-start"
            @click="selectedDepartment ? returnToOrganizations() : returnToMajorPicker()"
          >
            <ArrowLeftIcon data-icon="inline-start" />
            {{ selectedDepartment ? '选择其他学院' : '选择其他专业' }}
          </Button>
          <div v-if="selectedDepartment" class="min-w-0 sm:mr-auto">
            <p class="truncate text-sm font-medium">{{ selectedDepartment.name }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ selectedDepartment.path }}</p>
          </div>
          <Select
            v-if="selectedDepartment && majorOptions.length > 1"
            :model-value="selectedMajorId || 'ALL'"
            @update:model-value="filterByMajor(String($event ?? 'ALL'))"
          >
            <SelectTrigger class="w-full sm:w-[200px]" aria-label="按专业筛选">
              <SelectValue placeholder="全部专业" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部专业</SelectItem>
              <SelectItem v-for="major in majorOptions" :key="major.id" :value="major.id">
                {{ major.name }}
              </SelectItem>
            </SelectContent>
          </Select>
          <Select
            v-if="
              cohortOptions.length > 0 || classesInScope.some((item) => item.gradeYear === null)
            "
            v-model="gradeYearFilter"
          >
            <SelectTrigger class="w-full sm:w-[160px]" aria-label="按届别筛选">
              <SelectValue placeholder="全部届别" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部届别</SelectItem>
              <SelectItem v-for="year in cohortOptions" :key="year" :value="String(year)">
                {{ year }} 届
              </SelectItem>
              <SelectItem
                v-if="classesInScope.some((item) => item.gradeYear === null)"
                value="UNSET"
              >
                未设置届别
              </SelectItem>
            </SelectContent>
          </Select>
          <Badge variant="secondary" class="justify-center font-normal sm:ml-1">
            {{ visibleClassOptions.length }} 个班级
          </Badge>
        </div>

        <div
          v-if="visibleClassOptions.length === 0"
          class="rounded-xl border border-dashed px-5 py-12 text-center text-sm text-muted-foreground"
        >
          没有匹配的班级，请调整届别或搜索内容。
        </div>

        <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <button
            v-for="item in visibleClassOptions"
            :key="item.id"
            type="button"
            class="group flex min-h-32 w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-sm transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            @click="selectClass(item.id)"
          >
            <span
              class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary"
            >
              <Building2Icon class="size-5" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold">{{ item.name }}</span>
              <span class="mt-1.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
                {{ item.path }}
              </span>
              <span class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">
                查看本班学生
                <ChevronRightIcon
                  class="size-3.5 transition-transform group-hover:translate-x-0.5"
                />
              </span>
            </span>
          </button>
        </div>
      </div>
    </section>

    <div v-else class="flex flex-col gap-4">
      <div
        class="flex flex-wrap items-center gap-x-2 gap-y-3 rounded-xl border bg-muted/25 px-4 py-3"
      >
        <Button variant="ghost" size="sm" @click="returnToClasses">
          <ArrowLeftIcon data-icon="inline-start" />
          切换班级
        </Button>
        <div class="flex min-w-0 items-center gap-3">
          <span
            class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary"
          >
            <Building2Icon class="size-4.5" />
          </span>
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold">{{ selectedClass?.name }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ selectedClass?.path }}</p>
          </div>
          <Badge variant="secondary" class="ml-1 shrink-0 font-normal">{{ total }} 条记录</Badge>
        </div>
      </div>

      <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div class="relative flex-1 sm:max-w-xs">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            :model-value="keyword"
            class="pr-8 pl-9"
            placeholder="搜索学号或姓名"
            @update:model-value="keyword = String($event)"
            @keyup.enter="handleSearch"
          />
          <button
            v-if="keyword"
            type="button"
            class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            aria-label="清空搜索"
            @click="handleClearKeyword"
          >
            <XIcon class="size-3.5" />
          </button>
        </div>

        <Select :model-value="statusFilter" @update:model-value="handleStatusChange">
          <SelectTrigger class="w-full sm:w-[140px]" aria-label="学籍状态">
            <SelectValue placeholder="全部学籍" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">全部学籍</SelectItem>
            <SelectItem
              v-for="item in ENROLLMENT_STATUS_OPTIONS"
              :key="item.value"
              :value="item.value"
            >
              {{ item.label }}
            </SelectItem>
          </SelectContent>
        </Select>

        <Select :model-value="assignFilter" @update:model-value="handleAssignChange">
          <SelectTrigger class="w-full sm:w-[150px]" aria-label="分班状态">
            <SelectValue placeholder="全部分班状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">全部状态</SelectItem>
            <SelectItem v-if="!selectedClass" value="UNASSIGNED">只看未分班</SelectItem>
            <SelectItem value="UNBOUND">只看未绑定账号</SelectItem>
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

      <!-- 多选操作条：勾选多个未激活学生后批量发送激活码 -->
      <div
        v-if="selectionMode && selectedCount > 0"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2"
      >
        <p class="text-xs text-muted-foreground">
          已选择
          <span class="font-medium text-foreground">{{ selectedCount }}</span>
          个未激活学生
        </p>
        <div class="flex items-center gap-2">
          <Button variant="ghost" size="sm" class="h-8 text-xs" @click="clearSelection">
            取消选择
          </Button>
          <Button
            variant="secondary"
            size="sm"
            class="h-8 text-xs"
            @click="openSelectedActivationDialog"
          >
            <MailIcon data-icon="inline-start" />
            批量发送激活码（已选 {{ selectedCount }} 个）
          </Button>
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
        :selectable="selectionMode"
        :selected-keys="selectedKeys"
        :is-row-selectable="isRowSelectable"
        empty-title="没有匹配的学生档案"
        empty-description="调整筛选条件，或先为学生账号创建档案。"
        @update:page="changePage"
        @update:page-size="changePageSize"
        @update:selected-keys="handleSelectionChange"
        @row-click="openDetail"
      >
        <template #cell-studentNo="{ row }">
          <span class="font-mono text-xs">{{ row.studentNo }}</span>
        </template>

        <template #cell-realName="{ row }">
          <span class="font-medium">{{ row.realName }}</span>
        </template>

        <template #cell-className="{ row }">
          <Badge
            v-if="row.className"
            variant="secondary"
            class="h-5 max-w-[140px] min-w-0 px-2 py-0 text-[11px] font-normal leading-none"
            :title="row.className"
          >
            <span class="truncate">{{ row.className }}</span>
          </Badge>
          <span v-else class="text-xs text-muted-foreground">未分班</span>
        </template>

        <template #cell-majorName="{ row }">
          <span class="text-muted-foreground">{{ orPlaceholder(row.majorName) }}</span>
        </template>

        <template #cell-enrollmentStatus="{ row }">
          <StatusBadge
            :label="ENROLLMENT_STATUS_LABEL[row.enrollmentStatus]"
            :tone="ENROLLMENT_STATUS_TONE[row.enrollmentStatus]"
            size="sm"
          />
        </template>

        <template #cell-accountStatus="{ row }">
          <Badge v-if="!row.accountStatus" variant="outline">未注册</Badge>
          <StatusBadge
            v-else
            :label="USER_STATUS_LABEL[row.accountStatus]"
            :tone="USER_STATUS_TONE[row.accountStatus]"
            size="sm"
          />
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
                <DropdownMenuItem @click="openEdit(row)">编辑资料</DropdownMenuItem>
                <DropdownMenuItem
                  v-if="!row.isBound"
                  :disabled="!row.email"
                  @click="openSingleActivation(row)"
                >
                  单独发送激活码
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem @click="openTransfer(row)">
                  {{ row.classId ? '转班' : '分班' }}
                </DropdownMenuItem>
                <DropdownMenuItem @click="openStatus(row)">修改学籍状态</DropdownMenuItem>
                <DropdownMenuItem v-if="!row.isBound" @click="openEmail(row)">
                  修正档案邮箱
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="!row.isBound && row.hasBindingCode"
                  @click="handleResetBindingCode(row)"
                >
                  重置绑定码
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </template>
      </DataTable>
    </div>

    <!-- 新建 -->
    <Dialog v-model:open="createOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建学生档案</DialogTitle>
          <DialogDescription>
            花名册档案可先于账号建立；不填绑定码时系统会自动生成，创建后仅展示一次。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <Label>绑定账号（可选）</Label>
            <UserPicker v-model="selectedUser" :disabled="submitting" />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="student-name">学生姓名</Label>
            <Input
              id="student-name"
              :model-value="createForm.name"
              placeholder="与学籍一致"
              @update:model-value="createForm.name = String($event)"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="student-email">邮箱</Label>
            <Input
              id="student-email"
              :model-value="createForm.email"
              type="email"
              placeholder="学生注册时必须使用此邮箱"
              @update:model-value="createForm.email = String($event)"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="student-binding-code">绑定码（留空自动生成）</Label>
            <Input
              id="student-binding-code"
              :model-value="createForm.bindingCode"
              placeholder="留空由系统生成"
              @update:model-value="createForm.bindingCode = String($event)"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="student-no">学号</Label>
            <Input
              id="student-no"
              :model-value="createForm.studentNo"
              placeholder="例如 2021001001"
              @update:model-value="createForm.studentNo = String($event)"
            />
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>班级（可选）</Label>
              <Select
                :model-value="createForm.classId"
                @update:model-value="createForm.classId = String($event ?? '')"
              >
                <SelectTrigger class="w-full">
                  <SelectValue placeholder="暂不分班" />
                </SelectTrigger>
                <SelectContent class="max-h-64">
                  <SelectItem v-for="option in classOptions" :key="option.id" :value="option.id">
                    {{ option.path }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex flex-col gap-1.5">
              <Label for="enrollment-year">入学年份（可选）</Label>
              <Input
                id="enrollment-year"
                :model-value="createForm.enrollmentYear"
                placeholder="例如 2021"
                inputmode="numeric"
                @update:model-value="createForm.enrollmentYear = String($event)"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="createOpen = false">取消</Button>
          <Button :disabled="submitting" @click="submitCreate">创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 修正未激活学生的档案邮箱 -->
    <Dialog v-model:open="emailOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>修正档案邮箱</DialogTitle>
          <DialogDescription>
            学生 {{ emailTarget?.studentNo }} 的邮箱填写有误时可在此修正，之后重新发送激活码。
          </DialogDescription>
        </DialogHeader>
        <div class="flex flex-col gap-1.5">
          <Label for="correct-email">新邮箱</Label>
          <Input
            id="correct-email"
            v-model="emailValue"
            type="email"
            placeholder="请输入正确的邮箱地址"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" @click="emailOpen = false">取消</Button>
          <Button @click="submitEmail">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 一次性绑定码：明文只在此展示，关闭后无法再次查看 -->
    <Dialog v-model:open="bindingCodeDialog">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>一次性绑定码</DialogTitle>
          <DialogDescription>
            学号 {{ bindingCodeTarget }} 的绑定码仅显示这一次，请立即复制并发给学生。
          </DialogDescription>
        </DialogHeader>
        <div class="flex items-center gap-2 rounded-lg border border-border bg-muted/60 p-3">
          <code class="flex-1 font-mono text-sm break-all">{{ bindingCodeValue }}</code>
          <Button variant="outline" size="sm" @click="copyBindingCode">复制</Button>
        </div>
        <p class="text-xs text-muted-foreground">学生注册时同时填写学号与该绑定码即可关联档案。</p>
        <DialogFooter>
          <Button @click="bindingCodeDialog = false">我已保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 编辑 -->
    <Dialog v-model:open="editOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>编辑学生档案</DialogTitle>
          <DialogDescription>班级变更请使用「转班」，以保留完整历史。</DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <Label for="edit-student-no">学号</Label>
            <Input
              id="edit-student-no"
              :model-value="editForm.studentNo"
              @update:model-value="editForm.studentNo = String($event)"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="edit-enrollment-year">入学年份</Label>
            <Input
              id="edit-enrollment-year"
              :model-value="editForm.enrollmentYear"
              inputmode="numeric"
              placeholder="留空表示未填写"
              @update:model-value="editForm.enrollmentYear = String($event)"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="editOpen = false">取消</Button>
          <Button :disabled="submitting" @click="submitEdit">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 分班 / 转班 -->
    <Dialog v-model:open="transferOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ transferTarget?.classId ? '学生转班' : '首次分班' }}</DialogTitle>
          <DialogDescription>
            当前班级：{{
              transferTarget?.className ?? '未分班'
            }}。操作会写入分班历史并重算协管资格。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <Label>目标班级</Label>
            <Select
              :model-value="transferForm.targetClassId"
              @update:model-value="transferForm.targetClassId = String($event ?? '')"
            >
              <SelectTrigger class="w-full">
                <SelectValue placeholder="请选择目标班级" />
              </SelectTrigger>
              <SelectContent class="max-h-64">
                <SelectItem
                  v-for="option in transferClassOptions"
                  :key="option.id"
                  :value="option.id"
                >
                  {{ option.path }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label for="transfer-reason">原因</Label>
            <Textarea
              id="transfer-reason"
              :model-value="transferForm.reason"
              rows="3"
              placeholder="填写分班或转班原因，将记录到历史中"
              @update:model-value="transferForm.reason = String($event)"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" :disabled="submitting" @click="transferOpen = false"
            >取消</Button
          >
          <Button :disabled="submitting" @click="submitTransfer">确认</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 学籍状态 -->
    <Dialog v-model:open="statusOpen">
      <DialogContent class="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>修改学籍状态</DialogTitle>
          <DialogDescription>
            {{ statusTarget?.realName }}（{{ statusTarget?.studentNo }}）
          </DialogDescription>
        </DialogHeader>

        <Select :model-value="nextStatus" @update:model-value="handleNextStatus">
          <SelectTrigger class="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="item in ENROLLMENT_STATUS_OPTIONS"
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

    <!-- 详情 -->
    <Sheet v-model:open="detailOpen">
      <SheetContent class="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>学生档案详情</SheetTitle>
          <SheetDescription>基础信息、账号摘要与分班历史。</SheetDescription>
        </SheetHeader>

        <div class="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
          <div v-if="detailLoading" class="flex flex-col gap-2">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-4 w-2/3" />
            <Skeleton class="h-24 w-full" />
          </div>

          <p v-else-if="detailError" class="text-sm text-destructive">{{ detailError }}</p>

          <template v-else-if="detail">
            <section class="flex flex-col gap-2">
              <dl class="grid grid-cols-3 gap-y-2 text-sm">
                <dt class="text-muted-foreground">学号</dt>
                <dd class="col-span-2 font-mono text-xs">{{ detail.studentNo }}</dd>
                <dt class="text-muted-foreground">姓名</dt>
                <dd class="col-span-2 font-medium">{{ detail.realName }}</dd>
                <dt class="text-muted-foreground">班级</dt>
                <dd class="col-span-2">{{ detail.className ?? '未分班' }}</dd>
                <dt class="text-muted-foreground">专业</dt>
                <dd class="col-span-2">{{ orPlaceholder(detail.majorName) }}</dd>
                <dt class="text-muted-foreground">院系</dt>
                <dd class="col-span-2">{{ orPlaceholder(detail.departmentName) }}</dd>
                <dt class="text-muted-foreground">入学年份</dt>
                <dd class="col-span-2">{{ orPlaceholder(detail.enrollmentYear) }}</dd>
                <dt class="text-muted-foreground">学籍状态</dt>
                <dd class="col-span-2">
                  <StatusBadge
                    :label="ENROLLMENT_STATUS_LABEL[detail.enrollmentStatus]"
                    :tone="ENROLLMENT_STATUS_TONE[detail.enrollmentStatus]"
                    size="sm"
                  />
                </dd>
                <dt class="text-muted-foreground">最后更新</dt>
                <dd class="col-span-2">{{ formatDateTime(detail.updatedAt) }}</dd>
              </dl>
            </section>

            <Separator />

            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">账号</h3>
              <div v-if="detail.account" class="rounded-md border p-2.5 text-sm">
                <p class="font-medium">{{ detail.account.realName }}</p>
                <p class="text-xs text-muted-foreground">{{ detail.account.email }}</p>
                <p class="mt-1 text-xs text-muted-foreground">
                  手机号：{{ orPlaceholder(detail.account.phone) }}
                </p>
              </div>
              <p v-else class="text-sm text-muted-foreground">该学生尚未注册并绑定账号。</p>
            </section>

            <Separator />

            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">分班历史</h3>
              <p v-if="detail.transfers.length === 0" class="text-sm text-muted-foreground">
                暂无分班记录。
              </p>
              <ol v-else class="flex flex-col gap-2">
                <li
                  v-for="item in detail.transfers"
                  :key="item.id"
                  class="rounded-md border p-2.5 text-xs"
                >
                  <p class="text-sm">
                    {{ item.fromClassName ?? '未分班' }} → {{ item.toClassName }}
                  </p>
                  <p class="mt-1 text-muted-foreground">{{ item.reason }}</p>
                  <p class="mt-1 text-muted-foreground">
                    {{ formatDateTime(item.transferredAt) }}
                    <span v-if="item.transferredBy"> · {{ item.transferredBy.realName }}</span>
                  </p>
                </li>
              </ol>
            </section>
          </template>
        </div>
      </SheetContent>
    </Sheet>

    <!-- 批量发送激活码：全站通用邮件动效 -->
    <MailBatchSendDialog
      ref="activationDialog"
      v-model:open="activationOpen"
      :title="activationTitle"
      :description="activationDescription"
      :sending="activationSending"
      :result="activationResult"
      :cooldown="20"
      :send-label="activationSendLabel"
      success-title="发送完成"
      resend-label="重新发送"
      wait-label="__SECONDS__ 秒后重发"
      done-label="关闭"
      @send="handleSendActivations"
    />
  </BasicPage>
</template>
