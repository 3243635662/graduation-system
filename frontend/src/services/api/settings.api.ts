import { apiRequest } from '@/lib/api-client'
import type {
  CaptchaSettingsDto,
  StorageProviderCode,
  StorageSettingsDto,
  UpdateCaptchaSettingsInput,
} from '@graduation/shared'

const API = '/settings'

export function getStorageSettings(): Promise<StorageSettingsDto> {
  return apiRequest<StorageSettingsDto>(`${API}/storage`)
}

export function updateStorageSettings(provider: StorageProviderCode): Promise<StorageSettingsDto> {
  return apiRequest<StorageSettingsDto>(`${API}/storage`, {
    method: 'PATCH',
    body: { provider },
  })
}

/** 公开读取全局行为验证码开关（登录/注册等页面用） */
export function getCaptchaStatus(): Promise<CaptchaSettingsDto> {
  return apiRequest<CaptchaSettingsDto>('/auth/captcha/status')
}

/** 读取行为验证码设置（仅学校管理员） */
export function getCaptchaSettings(): Promise<CaptchaSettingsDto> {
  return apiRequest<CaptchaSettingsDto>(`${API}/captcha`)
}

/** 更新行为验证码开关（仅学校管理员） */
export function updateCaptchaSettings(enabled: boolean): Promise<CaptchaSettingsDto> {
  const input: UpdateCaptchaSettingsInput = { enabled }

  return apiRequest<CaptchaSettingsDto>(`${API}/captcha`, {
    method: 'PATCH',
    body: input,
  })
}
