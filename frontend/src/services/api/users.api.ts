import { API_BASE_URL, API_TIMEOUT } from '@/constants/app-config'
import { getAccessToken } from '@/lib/access-token'
import { apiRequest } from '@/lib/api-client'
import { ApiError, unwrapApiResponse } from '@/lib/api-response'
import { toQueryParams } from '@/lib/query'
import type { ApiResponse, ApiValidationIssue } from '@/services/types/response.type'
import type { AuthUser, PaginatedData, UpdateMyProfileInput, UserStatus } from '@graduation/shared'
import axios, { isAxiosError, isCancel } from 'axios'

import type { UserAccountItem, UserListQuery } from '../types/rbac.type'

export interface UploadAvatarOptions {
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

/**
 * 用户账号接口
 *
 * 注意：后端当前没有 PATCH /users/:id，
 * 因此账号管理页面只提供查询与详情，不提供修改（修改本人资料走 /users/me/profile）。
 */
export function listUsers(query: UserListQuery): Promise<PaginatedData<UserAccountItem>> {
  return apiRequest<PaginatedData<UserAccountItem>>('/users', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

export function getUser(id: string): Promise<UserAccountItem> {
  return apiRequest<UserAccountItem>(`/users/${id}`, { method: 'GET' })
}

export interface UpdateUserAccountInput {
  status?: UserStatus
  realName?: string
  phone?: string | null
}

/**
 * 管理员修改账号状态与公共资料
 *
 * 不包含头像、学号、工号、班级与组织归属；返回后由调用方重新拉取列表/详情。
 */
export function updateUserAccount(
  id: string,
  input: UpdateUserAccountInput,
): Promise<void> {
  return apiRequest<void>(`/users/${id}`, { method: 'PATCH', body: input })
}

/** 修改本人公共资料；返回最新的 AuthUser，供 Store 同步 */
export function updateMyProfile(input: UpdateMyProfileInput): Promise<AuthUser> {
  return apiRequest<AuthUser>('/users/me/profile', {
    method: 'PATCH',
    body: input,
  })
}

/**
 * 使用 Axios + FormData 上传个人头像至本站 NestJS 接口（流式转发至 img.scdn.io）。
 * 支持上传进度回调与 AbortSignal 取消请求。
 */
export async function uploadMyAvatar(
  file: File,
  options: UploadAvatarOptions = {},
): Promise<AuthUser> {
  const formData = new FormData()
  formData.append('image', file)

  const token = getAccessToken()

  try {
    const response = await axios.patch<ApiResponse<AuthUser>>('/users/me/avatar', formData, {
      baseURL: API_BASE_URL,
      timeout: Math.max(API_TIMEOUT ?? 5000, 25_000),
      withCredentials: true,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: options.signal,
      onUploadProgress: (event) => {
        if (!options.onProgress || !event.total) return
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100))
        options.onProgress(percent)
      },
    })

    return unwrapApiResponse(response.data)
  } catch (error) {
    if (isCancel(error)) {
      throw error
    }

    if (isAxiosError(error) && error.response?.data) {
      const body = error.response.data as Partial<ApiResponse<unknown>>
      if (typeof body.code === 'number' && typeof body.message === 'string') {
        const issues = Array.isArray(body.data) ? (body.data as ApiValidationIssue[]) : []
        throw new ApiError(body.code, body.message, issues, error.response.status)
      }
    }

    throw error
  }
}
