import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type {
  PaginatedData,
  SendStudentActivationInput,
  SendStudentActivationResult,
} from '@graduation/shared'

import type {
  BindingCodeResult,
  CreateStudentProfileInput,
  EnrollmentStatus,
  StudentListQuery,
  StudentProfileDetail,
  StudentProfileItem,
  TransferStudentInput,
  UpdateStudentProfileInput,
} from '../types/rbac.type'

/** 学生档案接口 */
export function listStudents(query: StudentListQuery): Promise<PaginatedData<StudentProfileItem>> {
  return apiRequest<PaginatedData<StudentProfileItem>>('/student-profiles', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

export function getStudent(id: string): Promise<StudentProfileDetail> {
  return apiRequest<StudentProfileDetail>(`/student-profiles/${id}`, { method: 'GET' })
}

export function createStudent(input: CreateStudentProfileInput): Promise<BindingCodeResult> {
  return apiRequest<BindingCodeResult>('/student-profiles', {
    method: 'POST',
    body: input,
  })
}

/** 批量发送激活码：不传目标发送全部未激活学生，也可按班级或勾选的 profileIds 发送 */
export function sendStudentActivations(
  input: SendStudentActivationInput = {},
): Promise<SendStudentActivationResult> {
  return apiRequest<SendStudentActivationResult>('/student-profiles/activations/send', {
    method: 'POST',
    body: input,
    // 批量 SMTP 发信耗时较长，放宽超时避免前端误报失败
    timeout: 120_000,
  })
}

/** 单独向某个未激活学生发送激活码 */
export function sendStudentActivation(id: string): Promise<SendStudentActivationResult> {
  return apiRequest<SendStudentActivationResult>(`/student-profiles/${id}/activations/send`, {
    method: 'POST',
    timeout: 30_000,
  })
}

/** 修正未激活学生的档案邮箱；已激活需走账号换绑 */
export function correctStudentEmail(
  id: string,
  email: string,
): Promise<{ id: string; studentNo: string; email: string }> {
  return apiRequest(`/student-profiles/${id}/email`, {
    method: 'PATCH',
    body: { email },
  })
}

/** 重新生成一次性绑定码；旧码立即失效，明文只返回一次 */
export function resetStudentBindingCode(id: string): Promise<BindingCodeResult> {
  return apiRequest<BindingCodeResult>(`/student-profiles/${id}/binding-code/reset`, {
    method: 'POST',
  })
}

export function updateStudent(
  id: string,
  input: UpdateStudentProfileInput,
): Promise<StudentProfileItem> {
  return apiRequest<StudentProfileItem>(`/student-profiles/${id}`, {
    method: 'PATCH',
    body: input,
  })
}

/** 首次分班与转班共用一个接口，都会写入分班/转班历史 */
export function transferStudent(
  id: string,
  input: TransferStudentInput,
): Promise<StudentProfileItem> {
  return apiRequest<StudentProfileItem>(`/student-profiles/${id}/transfer`, {
    method: 'POST',
    body: input,
  })
}

export function updateStudentStatus(
  id: string,
  enrollmentStatus: EnrollmentStatus,
): Promise<StudentProfileItem> {
  return apiRequest<StudentProfileItem>(`/student-profiles/${id}/status`, {
    method: 'PATCH',
    body: { enrollmentStatus },
  })
}
