/** 通用附件单文件上限：50MB */
export const DEFAULT_MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024

/** 上传流处理超时：60 秒 */
export const DEFAULT_UPLOAD_TIMEOUT_MS = 60_000

/** multipart 文件字段名 */
export const FILE_UPLOAD_FIELD_NAME = 'file'

/** 暂存文件后缀；只有 UploadStagingService 管理 */
export const STAGING_FILE_SUFFIX = '.part'

/** 过期暂存文件默认回收阈值：24 小时 */
export const DEFAULT_STALE_STAGING_MS = 24 * 60 * 60 * 1000

/**
 * HTTP 通用上传端点允许的用途白名单。
 *
 * 业务专用用途（论文、导入等）必须由对应业务模块完成授权后调用
 * FilesService.uploadFile()，不能通过通用端点直接上传。
 */
export const HTTP_UPLOAD_PURPOSES = ['GENERAL_ATTACHMENT'] as const

export type HttpUploadPurpose = (typeof HTTP_UPLOAD_PURPOSES)[number]
