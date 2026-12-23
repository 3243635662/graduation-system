import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type { PaginatedData } from '@graduation/shared'
import type {
  SendPersonnelActivationInput,
  SendPersonnelActivationResult,
} from '@graduation/shared'

import type {
  CreatePersonnelProfileInput,
  EmploymentStatus,
  PersonnelListQuery,
  PersonnelProfileDetail,
  PersonnelProfileItem,
  UpdatePersonnelProfileInput,
} from '../types/rbac.type'

/** 工作人员档案接口 */
export function listPersonnel(
  query: PersonnelListQuery,
): Promise<PaginatedData<PersonnelProfileItem>> {
  return apiRequest<PaginatedData<PersonnelProfileItem>>('/personnel-profiles', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

export function getPersonnel(id: string): Promise<PersonnelProfileDetail> {
  return apiRequest<PersonnelProfileDetail>(`/personnel-profiles/${id}`, { method: 'GET' })
}

export function createPersonnel(input: CreatePersonnelProfileInput): Promise<PersonnelProfileItem> {
  return apiRequest<PersonnelProfileItem>('/personnel-profiles', {
    method: 'POST',
    body: input,
  })
}

export function updatePersonnel(
  id: string,
  input: UpdatePersonnelProfileInput,
): Promise<PersonnelProfileItem> {
  return apiRequest<PersonnelProfileItem>(`/personnel-profiles/${id}`, {
    method: 'PATCH',
    body: input,
  })
}

export function updatePersonnelStatus(
  id: string,
  status: EmploymentStatus,
): Promise<PersonnelProfileItem> {
  return apiRequest<PersonnelProfileItem>(`/personnel-profiles/${id}/status`, {
    method: 'PATCH',
    body: { status },
  })
}

export function sendPersonnelActivations(
  input: SendPersonnelActivationInput = {},
): Promise<SendPersonnelActivationResult> {
  return apiRequest('/personnel-profiles/activations/send', {
    method: 'POST',
    body: input,
    timeout: 120_000,
  })
}

export function sendPersonnelActivation(id: string): Promise<SendPersonnelActivationResult> {
  return apiRequest(`/personnel-profiles/${id}/activations/send`, {
    method: 'POST',
    timeout: 30_000,
  })
}

export function correctPersonnelEmail(
  id: string,
  email: string,
): Promise<{ id: string; employeeNo: string | null; email: string }> {
  return apiRequest(`/personnel-profiles/${id}/email`, {
    method: 'PATCH',
    body: { email },
  })
}
