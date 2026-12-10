import {
  StorageAccessDeniedError,
  StorageConflictError,
  StorageConfigurationError,
  StorageCredentialsError,
  StorageError,
  StorageInvalidRangeError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from '../storage.errors.js'

export type QiniuOperation = 'putObject' | 'getObject' | 'headObject' | 'deleteObject'

const CREDENTIAL_ERROR_NAMES = new Set([
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'InvalidSecretKey',
  'InvalidSecurity',
  'RequestTimeTooSkewed',
])

const ACCESS_DENIED_NAMES = new Set([
  'AccessDenied',
  'AllAccessDisabled',
  'AccountProblem',
  'AuthorizationHeaderMalformed',
])

const NOT_FOUND_NAMES = new Set(['NoSuchKey', 'NotFound', 'NoSuchVersion'])

const CONFLICT_NAMES = new Set(['PreconditionFailed', 'ConditionalRequestConflict'])

const RETRYABLE_NAMES = new Set([
  'SlowDown',
  'Throttling',
  'ThrottlingException',
  'RequestLimitExceeded',
  'InternalError',
  'ServiceUnavailable',
  'NetworkingError',
  'TimeoutError',
  'RequestTimeout',
  'RequestTimeoutException',
])

const RETRYABLE_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ENETUNREACH',
  'ERR_STREAM_PREMATURE_CLOSE',
])

function readStringProperty(source: unknown, key: string): string | undefined {
  if (typeof source !== 'object' || source === null) return undefined

  const value = Reflect.get(source, key)

  return typeof value === 'string' ? value : undefined
}

function readNumberProperty(source: unknown, key: string): number | undefined {
  if (typeof source !== 'object' || source === null) return undefined

  const value = Reflect.get(source, key)

  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** AWS SDK 错误名，例如 NoSuchKey / AccessDenied */
export function awsErrorName(error: unknown): string | undefined {
  return readStringProperty(error, 'name') ?? readStringProperty(error, 'Code')
}

/** HTTP 状态码，来自 $metadata.httpStatusCode 或 statusCode */
export function awsHttpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined

  const metadata = Reflect.get(error, '$metadata')
  const fromMetadata = readNumberProperty(metadata, 'httpStatusCode')

  return fromMetadata ?? readNumberProperty(error, 'statusCode')
}

/** Node 网络错误码，例如 ECONNRESET */
export function networkErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined

  return readStringProperty(error, 'code')
}

export function isObjectNotFoundError(error: unknown): boolean {
  const name = awsErrorName(error)

  if (name !== undefined && NOT_FOUND_NAMES.has(name)) return true

  return awsHttpStatus(error) === 404
}

export function isAccessDeniedError(error: unknown): boolean {
  const name = awsErrorName(error)

  if (name !== undefined && ACCESS_DENIED_NAMES.has(name)) return true

  return awsHttpStatus(error) === 403
}

/**
 * 判断错误是否值得用新流重试一次。
 *
 * 只有网络中断、超时、限流与 5xx 才重试；4xx（含 412 条件失败）不重试，
 * 避免把"目标已存在"误当成瞬时故障。
 */
export function isRetryableStorageError(error: unknown): boolean {
  if (error instanceof StorageError) return false

  const status = awsHttpStatus(error)

  if (status !== undefined && status >= 400 && status < 500) return false

  const name = awsErrorName(error)

  if (name !== undefined && RETRYABLE_NAMES.has(name)) return true

  if (status !== undefined && status >= 500) return true

  const code = networkErrorCode(error)

  return code !== undefined && RETRYABLE_CODES.has(code)
}

/**
 * 统一把七牛 / AWS SDK 错误映射为存储子系统错误。
 *
 * 约束：
 * - 不把凭证错误误报成对象不存在；
 * - 不把权限失败误报成删除成功；
 * - message 只含操作名与 objectKey，不含 AK/SK、签名或认证请求头。
 */
export function mapQiniuError(
  error: unknown,
  operation: QiniuOperation,
  key: string,
): StorageError {
  if (error instanceof StorageError) return error

  const name = awsErrorName(error)
  const status = awsHttpStatus(error)
  const code = networkErrorCode(error)

  if (name === 'NoSuchBucket') {
    return new StorageConfigurationError('七牛 Bucket 不存在或名称不是控制台显示的 S3 空间名')
  }

  if (name !== undefined && CREDENTIAL_ERROR_NAMES.has(name)) {
    return new StorageCredentialsError(
      `七牛对象存储凭证校验失败（${operation}）`,
      error instanceof Error ? { cause: error } : undefined,
    )
  }

  if (isAccessDeniedError(error)) {
    return new StorageAccessDeniedError(
      `七牛对象存储拒绝访问（${operation}）：${key}`,
      error instanceof Error ? { cause: error } : undefined,
    )
  }

  if (name !== undefined && CONFLICT_NAMES.has(name)) {
    return new StorageConflictError(key)
  }

  if (status === 412) {
    return new StorageConflictError(key)
  }

  if (isObjectNotFoundError(error)) {
    return new StorageObjectNotFoundError(key)
  }

  if (name === 'InvalidRange' || status === 416) {
    // totalSize 未知时上层以 0 表示"无法确定分母"
    return new StorageInvalidRangeError(0)
  }

  if (name !== undefined && RETRYABLE_NAMES.has(name)) {
    return new StorageUnavailableError(
      `七牛对象存储暂时不可用（${operation}）：${key}`,
      error instanceof Error ? { cause: error } : undefined,
    )
  }

  if (status !== undefined && status >= 500) {
    return new StorageUnavailableError(
      `七牛对象存储服务端错误（${operation}）：${key}`,
      error instanceof Error ? { cause: error } : undefined,
    )
  }

  if (code !== undefined && RETRYABLE_CODES.has(code)) {
    return new StorageUnavailableError(
      `七牛对象存储连接中断（${operation}）：${key}`,
      error instanceof Error ? { cause: error } : undefined,
    )
  }

  return new StorageUnavailableError(
    `七牛对象存储请求失败（${operation}）：${key}`,
    error instanceof Error ? { cause: error } : undefined,
  )
}
