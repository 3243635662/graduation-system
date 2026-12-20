import { env } from '@/utils/env'
import { API_PREFIX, DEFAULT_API_TIMEOUT } from '@graduation/shared'

export const API_BASE_URL =
  `${env.VITE_SERVER_API_URL}${env.VITE_SERVER_API_PREFIX ?? `/${API_PREFIX}`}` as const

export const API_TIMEOUT = env.VITE_SERVER_API_TIMEOUT ?? DEFAULT_API_TIMEOUT

/** 导入预览/重校验/确认等长耗时接口的超时：略大于后端确认导入事务上限 120s */
export const LONG_RUNNING_API_TIMEOUT = 150_000
