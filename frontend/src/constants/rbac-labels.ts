import type {
  AssignmentRecordStatus,
  EmploymentStatus,
  EnrollmentStatus,
  OrganizationStatus,
  OrganizationType,
} from '@/services/types/rbac.type'
import type { UserStatus } from '@graduation/shared'

/**
 * 状态展示文案与色调
 *
 * 后端返回的是枚举编码，界面统一在这里映射成中文与色调，
 * 避免每个页面各写一份 switch，也方便后续接入 i18n。
 */
export type StatusTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral'

export const USER_STATUS_LABEL: Record<UserStatus, string> = {
  ACTIVE: '正常',
  DISABLED: '已停用',
  LOCKED: '已锁定',
}

export const USER_STATUS_TONE: Record<UserStatus, StatusTone> = {
  ACTIVE: 'success',
  DISABLED: 'neutral',
  LOCKED: 'danger',
}

export const EMPLOYMENT_STATUS_LABEL: Record<EmploymentStatus, string> = {
  ACTIVE: '在职',
  ON_LEAVE: '休假',
  LEFT: '离职',
}

export const EMPLOYMENT_STATUS_TONE: Record<EmploymentStatus, StatusTone> = {
  ACTIVE: 'success',
  ON_LEAVE: 'warning',
  LEFT: 'neutral',
}

export const ENROLLMENT_STATUS_LABEL: Record<EnrollmentStatus, string> = {
  ACTIVE: '在籍',
  SUSPENDED: '休学',
  GRADUATED: '毕业',
  WITHDRAWN: '退学',
}

export const ENROLLMENT_STATUS_TONE: Record<EnrollmentStatus, StatusTone> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  GRADUATED: 'info',
  WITHDRAWN: 'danger',
}

export const ORGANIZATION_TYPE_LABEL: Record<OrganizationType, string> = {
  SCHOOL: '学校',
  DEPARTMENT: '院系',
  MAJOR: '专业',
  CLASS: '班级',
}

export const ORGANIZATION_STATUS_LABEL: Record<OrganizationStatus, string> = {
  ACTIVE: '启用',
  DISABLED: '停用',
}

/** 数据范围中文名，用于角色分配时的说明 */
export const DATA_SCOPE_LABEL: Readonly<Partial<Record<string, string>>> = {
  GLOBAL: '全局',
  SCHOOL: '全校',
  DEPARTMENT: '院系',
  MAJOR: '专业',
  CLASS: '班级',
  ASSIGNED: '指定范围',
  SELF: '本人',
}

/**
 * 组织层级色
 *
 * 只映射到主题变量，具体颜色由当前套系的 chart 色盘决定；
 * 学校使用中性蓝灰，避免与 chart-1 主色撞色。
 */
export const ORGANIZATION_TYPE_COLOR_VAR: Record<OrganizationType, string> = {
  SCHOOL: 'var(--org-school)',
  DEPARTMENT: 'var(--org-department)',
  MAJOR: 'var(--org-major)',
  CLASS: 'var(--org-class)',
}

/**
 * 角色简称
 *
 * 列表等空间受限场景使用；完整名称仍以接口返回的 role.name 为准。
 * 后端出现新角色时回退到完整名称，不做静默丢弃。
 */
export const ROLE_SHORT_LABEL: Readonly<Partial<Record<string, string>>> = {
  PLATFORM_SUPER_ADMIN: '平台超管',
  SCHOOL_ADMIN: '学校管理员',
  DEPARTMENT_ADMIN: '院系管理员',
  MAJOR_ADMIN: '专业管理员',
  CLASS_COORDINATOR: '协管员',
  TEACHER: '教师',
  STUDENT: '学生',
}

/**
 * 角色徽章色
 *
 * 只映射到主题变量，具体颜色由当前套系的 --chart-* / --foreground 决定。
 * 切换 6 套主题或明暗模式时会自动同步，不再使用固定色值。
 */
export const ROLE_BADGE_COLOR_VAR: Readonly<Partial<Record<string, string>>> = {
  PLATFORM_SUPER_ADMIN: 'var(--role-platform)',
  SCHOOL_ADMIN: 'var(--role-school)',
  DEPARTMENT_ADMIN: 'var(--role-department)',
  MAJOR_ADMIN: 'var(--role-major)',
  CLASS_COORDINATOR: 'var(--role-coordinator)',
  TEACHER: 'var(--role-teacher)',
  STUDENT: 'var(--role-student)',
}

/** 未登记的新角色回退到中性色，避免与既有角色混淆 */
export const ROLE_BADGE_FALLBACK_COLOR_VAR = 'var(--muted-foreground)'

export const ASSIGNMENT_RECORD_STATUS_LABEL: Record<AssignmentRecordStatus, string> = {
  EFFECTIVE: '当前有效',
  REVOKED: '已撤销',
  ALL: '全部',
}

/** 各状态筛选下拉的选项（顺序即展示顺序） */
export const USER_STATUS_OPTIONS = (['ACTIVE', 'DISABLED', 'LOCKED'] as const).map((value) => ({
  value,
  label: USER_STATUS_LABEL[value],
}))

export const EMPLOYMENT_STATUS_OPTIONS = (['ACTIVE', 'ON_LEAVE', 'LEFT'] as const).map((value) => ({
  value,
  label: EMPLOYMENT_STATUS_LABEL[value],
}))

export const ENROLLMENT_STATUS_OPTIONS = (
  ['ACTIVE', 'SUSPENDED', 'GRADUATED', 'WITHDRAWN'] as const
).map((value) => ({ value, label: ENROLLMENT_STATUS_LABEL[value] }))

export const ASSIGNMENT_RECORD_STATUS_OPTIONS = (['EFFECTIVE', 'REVOKED', 'ALL'] as const).map(
  (value) => ({ value, label: ASSIGNMENT_RECORD_STATUS_LABEL[value] }),
)
