/**
 * 文件业务错误。
 *
 * code 用于审计 errorCode 与 Controller 的 HTTP 映射；
 * 不直接把内部存储路径、密钥或正文放入错误消息。
 */
export class FileError extends Error {
  constructor(
    message: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = new.target.name
  }
}

export class FilePurposeNotAllowedError extends FileError {
  constructor(readonly purpose: string) {
    super(`不支持的文件用途：${purpose}`, 'FILE_PURPOSE_NOT_ALLOWED')
  }
}

export class FileTooLargeError extends FileError {
  constructor(readonly maxSizeBytes: number) {
    super(`文件大小超过限制（最大 ${maxSizeBytes} 字节）`, 'FILE_TOO_LARGE')
  }
}

export class FileTypeNotAllowedError extends FileError {
  constructor(message = '文件类型不在允许范围内') {
    super(message, 'FILE_TYPE_NOT_ALLOWED')
  }
}

export class FileUploadAbortedError extends FileError {
  constructor() {
    super('客户端已取消上传', 'FILE_UPLOAD_ABORTED')
  }
}

export class FileUploadTimeoutError extends FileError {
  constructor() {
    super('文件上传超时', 'FILE_UPLOAD_TIMEOUT')
  }
}

export class FileUploadFailedError extends FileError {
  constructor(message = '文件上传失败', options?: ErrorOptions) {
    super(message, 'FILE_UPLOAD_FAILED', options)
  }
}

export class FileNotFoundError extends FileError {
  constructor(readonly fileId: string) {
    super(`文件不存在：${fileId}`, 'FILE_NOT_FOUND')
  }
}

export class FileNotAvailableError extends FileError {
  constructor(readonly status: string) {
    super(`文件当前状态不允许该操作：${status}`, 'FILE_NOT_AVAILABLE')
  }
}

export class FileAccessDeniedError extends FileError {
  constructor(message = '无权访问该文件') {
    super(message, 'FILE_ACCESS_DENIED')
  }
}

export class FileReferencedError extends FileError {
  constructor(readonly fileId: string) {
    super(`文件仍被业务记录引用，不能删除：${fileId}`, 'FILE_REFERENCED')
  }
}

export class FileRangeNotSatisfiableError extends FileError {
  constructor(readonly totalSize: number) {
    super(`Range 请求超出文件大小（${totalSize} 字节）`, 'FILE_RANGE_NOT_SATISFIABLE')
  }
}
