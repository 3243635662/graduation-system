/** 教职工身份类型：只有 TEACHER 会建立教师档案并授予 TEACHER */
export type StaffKind = 'TEACHER' | 'COUNSELOR' | 'STAFF'

export interface CreateStaffAccountInput {
  employeeNo: string
  name: string
  primaryOrganizationUnitId: string
  kind: StaffKind
  positionName?: string | null
  teacherNo?: string | null
  title?: string | null
}

export interface StaffAccountResult {
  user: { id: string; realName: string }
  personnelProfile: { id: string; userId: string; employeeNo: string }
  teacherProfile: { id: string; teacherNo: string } | null
  /** 临时密码仅创建时返回一次 */
  temporaryPassword: string
}

export interface BindStudentProfileInput {
  studentNo: string
  bindingCode: string
}

export type SupervisionSource = 'BIDIRECTIONAL' | 'MANUAL' | 'IMPORT'

export interface AssignSupervisionInput {
  studentProfileId: string
  teacherProfileId: string
  batchId: string
  isPrimary: boolean
  source: SupervisionSource
  validUntil?: string | null
}

export interface ReassignSupervisionInput {
  teacherProfileId: string
  source: SupervisionSource
  reason: string
}

export type ImportCenterType =
  | 'ORGANIZATION_UNIT'
  | 'STUDENT_ROSTER'
  | 'PERSONNEL_ROSTER'
  | 'SUPERVISION_ASSIGNMENT'
  | 'COUNSELOR_CLASS_ASSIGNMENT'
  | 'ROLE_ASSIGNMENT'
