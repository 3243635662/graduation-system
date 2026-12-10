/**
 * 存储子系统错误基类。
 *
 * 错误码用于服务端日志与上层映射，不直接作为客户端响应体；
 * 具体 HTTP 映射在 FilesModule / 全局异常过滤器中完成（Phase 2）。
 */
export class StorageError extends Error {
  constructor(
    message: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = new.target.name
  }
}

/** 配置非法或缺失 */
export class StorageConfigurationError extends StorageError {
  constructor(message: string) {
    super(message, 'STORAGE_CONFIGURATION_INVALID')
  }
}

/** objectKey 不符合后端生成规范，或试图越出存储根目录 */
export class StorageInvalidKeyError extends StorageError {
  constructor(message = 'objectKey 非法') {
    super(message, 'STORAGE_INVALID_KEY')
  }
}

/** 对象不存在（读取 / 删除重试等场景） */
export class StorageObjectNotFoundError extends StorageError {
  constructor(readonly key: string) {
    super(`存储对象不存在：${key}`, 'STORAGE_OBJECT_NOT_FOUND')
  }
}

/** 目标对象已存在，拒绝覆盖 */
export class StorageConflictError extends StorageError {
  constructor(readonly key: string) {
    super(`存储对象已存在，拒绝覆盖：${key}`, 'STORAGE_OBJECT_CONFLICT')
  }
}

/** 实际写入字节数与声明不一致 */
export class StorageSizeMismatchError extends StorageError {
  constructor(
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`写入字节数与声明不一致：声明 ${expected}，实际 ${actual}`, 'STORAGE_SIZE_MISMATCH')
  }
}

/** Range 请求非法；totalSize 用于拼 Content-Range: bytes * /N */
export class StorageInvalidRangeError extends StorageError {
  constructor(readonly totalSize: number) {
    super(`Range 请求非法：对象总大小 ${totalSize}`, 'STORAGE_INVALID_RANGE')
  }
}

/** 磁盘读写等底层操作失败 */
export class StorageUnavailableError extends StorageError {
  constructor(message = '本地存储不可用', options?: ErrorOptions) {
    super(message, 'STORAGE_UNAVAILABLE', options)
  }
}

/** 按 provider 查找时未注册对应适配器 */
export class StorageProviderNotRegisteredError extends StorageError {
  constructor(readonly provider: string) {
    super(`未注册的存储 Provider：${provider}`, 'STORAGE_PROVIDER_NOT_REGISTERED')
  }
}

/**
 * 远端拒绝访问（403 / AccessDenied）。
 *
 * 与"对象不存在"严格区分：调用方不应把权限失败当作 null 或删除成功。
 */
export class StorageAccessDeniedError extends StorageError {
  constructor(message = '对象存储拒绝访问', options?: ErrorOptions) {
    super(message, 'STORAGE_ACCESS_DENIED', options)
  }
}

/**
 * 凭证无效（InvalidAccessKeyId / SignatureDoesNotMatch 等）。
 *
 * message 只描述分类，不包含 AK/SK、签名串或认证请求头。
 */
export class StorageCredentialsError extends StorageError {
  constructor(message = '对象存储凭证无效或签名校验失败', options?: ErrorOptions) {
    super(message, 'STORAGE_CREDENTIALS_INVALID', options)
  }
}
