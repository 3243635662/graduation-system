import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type { PaginatedData } from '@graduation/shared'
import type {
  AssignSupervisionInput,
  BindStudentProfileInput,
  CreateStaffAccountInput,
  ReassignSupervisionInput,
  StaffAccountResult,
} from '@graduation/shared'

/** 花名册绑定：已注册账号用学号 + 一次性绑定码关联档案 */
export function bindStudentProfile(input: BindStudentProfileInput): Promise<{
  id: string
  studentNo: string
  name: string
  userId: string
}> {
  return apiRequest('/student-profiles/bind', { method: 'POST', body: input })
}

/** 学校统一创建教职工账号；临时密码仅此响应返回一次 */
export function createStaffAccount(input: CreateStaffAccountInput): Promise<StaffAccountResult> {
  return apiRequest('/staff-accounts', { method: 'POST', body: input })
}

export interface SupervisionItem {
  id: string
  studentProfileId: string
  teacherProfileId: string
  batchId: string
  isPrimary: boolean
  source: string
  studentProfile?: { studentNo: string; name: string }
  teacherProfile?: { teacherNo: string }
}

export function listSupervisions(query: {
  page: number
  pageSize: number
  batchId?: string
  studentProfileId?: string
  teacherProfileId?: string
}): Promise<PaginatedData<SupervisionItem>> {
  return apiRequest('/supervisions', { method: 'GET', query: toQueryParams(query) })
}

export function assignSupervision(input: AssignSupervisionInput): Promise<SupervisionItem> {
  return apiRequest('/supervisions', { method: 'POST', body: input })
}

export function revokeSupervision(id: string, reason: string): Promise<string> {
  return apiRequest(`/supervisions/${id}`, { method: 'DELETE', body: { reason } })
}

export function reassignSupervision(
  id: string,
  input: ReassignSupervisionInput,
): Promise<SupervisionItem> {
  return apiRequest(`/supervisions/${id}/reassign`, { method: 'PATCH', body: input })
}
