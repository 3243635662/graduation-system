import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type { PaginatedData } from '@graduation/shared'

import type {
  ClassAffairsListQuery,
  CoordinatorOverrideItem,
  CounselorAssignmentItem,
  TeacherClassDutyItem,
  MyClassItem,
  MyTeacherClassDutyItem,
} from '../types/class-affairs.type'

export interface CreateTeacherClassDutyInput {
  teacherId: string
  classId: string
  validFrom?: string
  validUntil?: string | null
}

/** 创建班主任任职 */
export function createTeacherClassDuty(
  input: CreateTeacherClassDutyInput,
): Promise<TeacherClassDutyItem> {
  return apiRequest<TeacherClassDutyItem>('/teacher-class-duties', {
    method: 'POST',
    body: input,
  })
}

/** 撤销班主任任职 */
export function revokeTeacherClassDuty(id: string): Promise<void> {
  return apiRequest<void>(`/teacher-class-duties/${id}/revoke`, { method: 'POST' })
}

/** 班主任任职列表 */
export function listTeacherClassDuties(
  query: ClassAffairsListQuery,
): Promise<PaginatedData<TeacherClassDutyItem>> {
  return apiRequest<PaginatedData<TeacherClassDutyItem>>('/teacher-class-duties', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 当前用户的个人班级职责，不暴露管理端授权列表。 */
export function listMyClasses(): Promise<MyClassItem[]> {
  return apiRequest<MyClassItem[]>('/my-classes', { method: 'GET' })
}

export function listMyTeacherClassDuties(): Promise<MyTeacherClassDutyItem[]> {
  return apiRequest<MyTeacherClassDutyItem[]>('/my-classes/teacher-duties', { method: 'GET' })
}

/** 辅导员班级分配（只读列表） */
export function listCounselorAssignments(
  query: ClassAffairsListQuery,
): Promise<PaginatedData<CounselorAssignmentItem>> {
  return apiRequest<PaginatedData<CounselorAssignmentItem>>('/counselor-class-assignments', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 协管员资格特殊覆盖授权（只读列表） */
export function listCoordinatorOverrides(
  query: ClassAffairsListQuery,
): Promise<PaginatedData<CoordinatorOverrideItem>> {
  return apiRequest<PaginatedData<CoordinatorOverrideItem>>('/coordinator-overrides', {
    method: 'GET',
    query: toQueryParams(query),
  })
}
