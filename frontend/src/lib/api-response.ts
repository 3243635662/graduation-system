import {
  API_SUCCESS_CODE,
  type ApiResponse,
  type ApiValidationIssue,
} from '@/services/types/response.type'

/** 前端本地错误码：无后端业务码时的网络 / HTTP 错误 */
const LOCAL_API_ERROR_CODE = -1

const HTTP_FRIENDLY_MESSAGES: Readonly<Record<number, string>> = {
  400: '请求参数有误，请检查后重试',
  401: '登录状态已失效，请重新登录',
  403: '没有权限执行此操作',
  404: '请求的数据不存在或已被删除',
  408: '请求超时，请稍后重试',
  409: '当前状态冲突，请刷新页面后重试',
  413: '内容过大，请压缩后重试',
  415: '文件类型不受支持',
  429: '操作过于频繁，请稍后再试',
  500: '服务器暂时繁忙，请稍后重试',
  502: '服务暂时不可用，请稍后重试',
  503: '服务正在维护，请稍后重试',
  504: '请求超时，请稍后重试',
}

const NETWORK_ERROR_PATTERN =
  /fetch failed|failed to fetch|networkerror|network error|econnrefused|err_network|err_connection|etimedout|timeout|aborted|502 bad gateway|503 service unavailable|504 gateway timeout/i

function friendlyMessageForHttpStatus(status: number | undefined): string | null {
  if (status === undefined) return null

  return HTTP_FRIENDLY_MESSAGES[status] ?? null
}

function friendlyMessageForError(error: Error): string | null {
  return NETWORK_ERROR_PATTERN.test(error.message) ? '网络连接异常，请检查网络后重试' : null
}

/**
 * 统一 API 错误
 *
 * 业务码非 0、HTTP 异常或网络异常时抛出，
 * 让业务层只需处理一种错误对象，且不会把底层报文直接展示给用户。
 */
export class ApiError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly issues: ApiValidationIssue[] = [],
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function isApiErrorBody(value: unknown): value is {
  code: number
  data: unknown
  message: string
} {
  if (typeof value !== 'object' || value === null) return false

  const body = value as Record<string, unknown>
  return typeof body.code === 'number' && typeof body.message === 'string'
}

/**
 * 校验业务码并解包 data。
 *
 * 成功响应的 data 可能为 null（后端 `result ?? null`），此处视为异常，
 * 避免组件里到处出现 `data.data ?? 默认值`。
 */
export function unwrapApiResponse<T>(response: ApiResponse<T>): T {
  if (response.code !== API_SUCCESS_CODE) {
    const issues = Array.isArray(response.data) ? (response.data as ApiValidationIssue[]) : []

    throw new ApiError(response.code, response.message, issues)
  }

  if (response.data === null) {
    throw new ApiError(response.code, '响应数据为空')
  }

  return response.data
}

/**
 * 将 ofetch 的 HTTP 异常转换为 ApiError；非后端格式的错误保持原样。
 */
export function toApiError(error: unknown): Error {
  if (error instanceof ApiError) return error

  if (typeof error === 'object' && error !== null) {
    const fetchError = error as {
      status?: number
      data?: unknown
      response?: { status?: number; data?: unknown; _data?: unknown } & Record<string, unknown>
    }
    const body = fetchError.data ?? fetchError.response?.['_data'] ?? fetchError.response?.['data']

    if (isApiErrorBody(body)) {
      const issues = Array.isArray(body.data) ? (body.data as ApiValidationIssue[]) : []

      return new ApiError(
        body.code,
        body.message,
        issues,
        fetchError.status ?? fetchError.response?.status,
      )
    }

    const status = fetchError.status ?? fetchError.response?.status
    const httpMessage = friendlyMessageForHttpStatus(status)

    if (httpMessage) return new ApiError(LOCAL_API_ERROR_CODE, httpMessage, [], status)
  }

  if (error instanceof Error) {
    const networkMessage = friendlyMessageForError(error)

    if (networkMessage) return new ApiError(LOCAL_API_ERROR_CODE, networkMessage)
  }

  return new ApiError(LOCAL_API_ERROR_CODE, '请求失败，请稍后重试')
}
