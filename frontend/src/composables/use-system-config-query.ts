import { ApiError } from '@/lib/api-response'
import type { ApiResponse } from '@/services/types/response.type'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed } from 'vue'
import type { z } from 'zod'

/**
 * 系统配置读取链路
 *
 * 原先这里依赖 example-system-config.api.ts 的内存假数据（setTimeout + mockData），
 * 会让调用方误以为配置已经持久化。后端目前没有通用系统配置接口，
 * 因此这里不再使用 mock：一旦调用直接抛出明确错误，避免误用。
 *
 * resolveSystemConfigValue 是纯解析工具，保留供已有配置值校验使用。
 */

export interface SystemConfigRecord {
  key: string
  value: string
  description?: string
}

const NOT_IMPLEMENTED_MESSAGE = '系统配置接口尚未接入后端，暂不可使用'

function unavailable(): never {
  throw new ApiError(50000, NOT_IMPLEMENTED_MESSAGE)
}

/**
 * Parse and validate a raw JSON string config value against a Zod schema.
 */
export function resolveSystemConfigValue<S extends z.ZodObject<z.ZodRawShape>>(
  rawValue: string | undefined,
  schema: S,
  fallback: Readonly<z.input<S>>,
): z.input<S> {
  if (!rawValue) return { ...fallback } as z.input<S>

  try {
    const parsed: unknown = JSON.parse(rawValue)
    const result = schema.safeParse(parsed)
    return result.success ? (result.data as z.input<S>) : ({ ...fallback } as z.input<S>)
  } catch {
    return { ...fallback } as z.input<S>
  }
}

export function useGetSystemConfigByKeyQuery(key: string) {
  return useQuery<ApiResponse<SystemConfigRecord>, Error>({
    queryKey: ['useGetSystemConfigByKeyQuery', key],
    queryFn: () => unavailable(),
  })
}

export function useUpdateSystemConfigByKeyMutation(key: string) {
  const queryClient = useQueryClient()

  return useMutation<ApiResponse<SystemConfigRecord>, Error, SystemConfigRecord>({
    mutationKey: ['useUpdateSystemConfigByKeyMutation', key],
    mutationFn: () => unavailable(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['useGetSystemConfigByKeyQuery', key] })
    },
  })
}

export function useCreateSystemMutation() {
  const queryClient = useQueryClient()

  return useMutation<ApiResponse<SystemConfigRecord>, Error, SystemConfigRecord>({
    mutationKey: ['useCreateSystemMutation'],
    mutationFn: () => unavailable(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['useGetSystemConfigByKeyQuery'] })
    },
  })
}

export function useSystemConfigQuery(key: string) {
  const { data: systemConfigData, isPending: isGetting } = useGetSystemConfigByKeyQuery(key)
  const { mutate: create, isPending: isCreating } = useCreateSystemMutation()
  const { mutate: update, isPending: isUpdating } = useUpdateSystemConfigByKeyMutation(key)
  const isPending = computed(() => isCreating.value || isUpdating.value)

  return {
    data: systemConfigData,
    isGetting,
    isPending,
    create,
    update,
  }
}
