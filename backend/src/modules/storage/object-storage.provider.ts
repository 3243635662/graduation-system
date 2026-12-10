import type { Readable } from 'node:stream'

import type { StorageProvider } from '../../../generated/prisma/client.js'

/**
 * 上传输入。
 *
 * 唯一约定的上传形态是 streamFactory：Provider 需要重试时必须能再次取得新流，
 * 不得持有只能消费一次的 Readable。
 */
export interface PutObjectInput {
  /** 后端生成的 objectKey，禁止来自客户端 */
  key: string
  /** 每次调用返回一个新的 Node.js Readable */
  streamFactory: () => Readable
  /** 由后端最终确定的字节数；S3 流式上传需要 ContentLength */
  sizeBytes: number
  contentType: string
  /** 后端计算的 SHA-256，仅用于完整性记录，不当作 ETag */
  sha256?: string
  /** 覆盖保护：存在则拒绝，不静默覆盖；是否原子取决于 Provider 能力声明 */
  ifNoneMatch?: true
}

/**
 * 对象所属位置。
 *
 * 只有 FileObject 记录了这些字段的 Provider 才需要它；未记录时（例如 LOCAL）
 * 传 null / 省略，由 Provider 使用自身配置。
 */
export interface ObjectLocation {
  /** 文件写入时使用的 Bucket；Qiniu 读取历史文件时以记录为准 */
  bucketName?: string | null
  /** 文件写入时使用的 Region；与当前配置不一致时明确报错 */
  region?: string | null
}

export interface GetObjectInput {
  key: string
  /** 闭区间字节范围；end 省略表示到文件尾 */
  range?: { start: number; end?: number }
  /** 历史文件按自身记录的位置读取，不按当前默认配置 */
  location?: ObjectLocation
}

/** 读取结果；stream 是读取侧输出流，与上传输入的 streamFactory 不同 */
export interface StorageReadResult {
  stream: Readable
  /** 完整对象总字节数，用于 Content-Range 的分母 */
  totalSize: number
  /** 本次响应实际发送的字节数，用于 Content-Length */
  contentLength: number
  /** 200（全量）或 206（部分） */
  partial: boolean
  contentType: string | null
  etag?: string
  /** 206 时的 Content-Range，例如 bytes 0-999/5000 */
  contentRange?: string
  lastModified?: Date
}

export interface StoredObjectMetadata {
  key: string
  sizeBytes: number
  etag?: string
  lastModified?: Date
}

/**
 * 同 key 覆盖保护能力。
 *
 * - `atomic`：服务端保证目标已存在时原子失败（Local 的硬链接/独占创建）；
 * - `best-effort`：会发送条件写请求头，但服务端是否强制执行未经文档保证；
 * - `none`：完全依赖调用方生成的高唯一 objectKey。
 */
export type WriteConflictProtection = 'atomic' | 'best-effort' | 'none'

/**
 * 对象存储统一接口。
 *
 * 核心能力只包含已验证的 Put / Get / Head / Delete；
 * 预签名等可选能力不在此接口中，避免所有 Provider 被迫实现无法支持的能力。
 */
export interface ObjectStorageProvider {
  readonly provider: StorageProvider
  /** 写入使用的 Bucket；LOCAL 不声明 */
  readonly bucketName?: string
  /** 写入使用的 Region；LOCAL 不声明 */
  readonly region?: string
  /** 不声明时视为不承诺覆盖保护（调用方不得假设） */
  readonly writeConflictProtection?: WriteConflictProtection
  putObject(input: PutObjectInput): Promise<StoredObjectMetadata>
  getObject(input: GetObjectInput): Promise<StorageReadResult>
  headObject(key: string, location?: ObjectLocation): Promise<StoredObjectMetadata | null>
  deleteObject(key: string, location?: ObjectLocation): Promise<void>
}
