import { apiRequest } from '@/lib/api-client'
import type { StorageProviderCode, StorageSettingsDto } from '@graduation/shared'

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
