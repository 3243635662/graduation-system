import path from 'node:path'

import type { StorageProvider } from '../../../generated/prisma/client.js'
import { StorageConfigurationError } from './storage.errors.js'

/** 未显式配置时的默认 Provider */
export const DEFAULT_STORAGE_PROVIDER: StorageProvider = 'LOCAL'

/** 本地正式文件目录默认值（相对进程工作目录，通常为 backend/） */
export const DEFAULT_LOCAL_ROOT = './.data/private-files'

/** 上传暂存目录默认值；仅 UploadStagingService 读取 */
export const DEFAULT_TEMP_ROOT = './.data/upload-tmp'

/**
 * 七牛 Kodo（S3 兼容）配置。
 *
 * 只保存非机密以外的字段供 Provider 使用；accessKey / secretKey 仅在
 * 构造 S3Client 时读取，任何日志、异常与 DTO 都不得输出。
 */
export interface QiniuStorageConfig {
  accessKey: string
  secretKey: string
  /** 七牛控制台显示的 S3 空间名，不是下载域名 */
  bucket: string
  region: string
  /** S3 API 端点，例如 https://s3.cn-south-1.qiniucs.com */
  endpoint: string
}

/** 存储运行时配置 */
export interface StorageConfig {
  /** 新上传默认写入的 Provider；只影响新上传，不影响历史文件读取 */
  defaultProvider: StorageProvider
  /** 正式文件目录绝对路径；LocalStorageProvider 使用 */
  localRoot: string
  /** 上传暂存目录绝对路径；UploadStagingService 独占使用 */
  tempRoot: string
  /** 七牛配置；未配置（或 LOCAL 模式下未提供凭证）时为 undefined */
  qiniu?: QiniuStorageConfig
}

/** 注入令牌：测试可直接注入自定义配置，无需读环境变量 */
export const STORAGE_CONFIG = Symbol('STORAGE_CONFIG')

/** 七牛 S3 空间名：小写字母、数字与中划线，3-63 位 */
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/

/** 区域标识：例如 cn-south-1 */
const REGION_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 读写环境变量：去空白，空字符串视同未配置 */
function readEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const raw = env[key]

  if (raw === undefined) return undefined

  const trimmed = raw.trim()

  return trimmed === '' ? undefined : trimmed
}

/** 读取多个候选变量名中的第一个非空值 */
function readFirstEnv(env: NodeJS.ProcessEnv, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = readEnv(env, key)

    if (value !== undefined) return value
  }

  return undefined
}

/** 解析 STORAGE_DEFAULT_PROVIDER；QINIU 作为 QINIU_S3 的别名接受 */
function parseDefaultProvider(raw: string | undefined): StorageProvider {
  const normalized = (raw ?? DEFAULT_STORAGE_PROVIDER).trim().toUpperCase()

  if (normalized === 'LOCAL') return 'LOCAL'

  if (normalized === 'QINIU' || normalized === 'QINIU_S3') return 'QINIU_S3'

  throw new StorageConfigurationError(
    `STORAGE_DEFAULT_PROVIDER 只支持 LOCAL / QINIU_S3，当前为 ${normalized || '(空)'}`,
  )
}

/**
 * 校验七牛 S3 端点。
 *
 * 只接受 https 的裸端点：不得携带路径、查询串、片段或内嵌凭证，
 * 也不接受把下载域名（QINIU_DOMAIN）当作 S3 API 地址。
 */
function assertEndpoint(value: string): string {
  let url: URL

  try {
    url = new URL(value)
  } catch {
    throw new StorageConfigurationError('QINIU_ENDPOINT 不是合法 URL')
  }

  if (url.protocol !== 'https:') {
    throw new StorageConfigurationError('QINIU_ENDPOINT 必须使用 https')
  }

  if (url.hostname === '') {
    throw new StorageConfigurationError('QINIU_ENDPOINT 缺少主机名')
  }

  if (url.username !== '' || url.password !== '') {
    throw new StorageConfigurationError('QINIU_ENDPOINT 不得包含凭证')
  }

  if (url.search !== '' || url.hash !== '') {
    throw new StorageConfigurationError('QINIU_ENDPOINT 不得包含查询串或片段')
  }

  if (url.pathname !== '/' && url.pathname !== '') {
    throw new StorageConfigurationError('QINIU_ENDPOINT 不得包含路径')
  }

  return `${url.protocol}//${url.host}`
}

/** 校验七牛 S3 空间名（Provider 读取历史记录时复用） */
export function assertBucketName(value: string): string {
  if (!BUCKET_PATTERN.test(value)) {
    throw new StorageConfigurationError(
      'QINIU_BUCKET 必须是七牛控制台显示的 S3 空间名（小写字母、数字、中划线，3-63 位）',
    )
  }

  return value
}

/** 校验区域标识（Provider 与配置共用） */
export function assertRegionName(value: string): string {
  if (!REGION_PATTERN.test(value) || value.length > 32) {
    throw new StorageConfigurationError('QINIU_REGION 非法，应形如 cn-south-1')
  }

  return value
}

function assertCredential(value: string, name: string): string {
  if (/\s/.test(value)) {
    throw new StorageConfigurationError(`${name} 不能包含空白字符`)
  }

  return value
}

/**
 * 解析七牛配置。
 *
 * 规则：
 * - 未提供 AK/SK → 视为未配置，返回 undefined（LOCAL 模式可正常启动）；
 * - 提供了 AK/SK 但缺少 Bucket / Region / Endpoint → 明确报错，不静默忽略；
 * - Endpoint、Region、Bucket 一律校验。
 */
function loadQiniuConfig(
  env: NodeJS.ProcessEnv,
  defaultProvider: StorageProvider,
): QiniuStorageConfig | undefined {
  const accessKey = readEnv(env, 'QINIU_ACCESS_KEY')
  const secretKey = readEnv(env, 'QINIU_SECRET_KEY')
  const bucket = readFirstEnv(env, ['QINIU_S3_BUCKET', 'QINIU_BUCKET'])
  const region = readEnv(env, 'QINIU_REGION')
  const endpoint = readFirstEnv(env, ['QINIU_S3_ENDPOINT', 'QINIU_ENDPOINT'])

  const hasAny = [accessKey, secretKey, bucket, region, endpoint].some(
    (value) => value !== undefined,
  )

  if (!hasAny) {
    if (defaultProvider === 'QINIU_S3') {
      throw new StorageConfigurationError(
        'STORAGE_DEFAULT_PROVIDER=QINIU_S3 但未配置七牛 AK/SK/Bucket/Region/Endpoint',
      )
    }

    return undefined
  }

  if (accessKey === undefined || secretKey === undefined) {
    if (defaultProvider === 'QINIU_S3') {
      throw new StorageConfigurationError(
        'STORAGE_DEFAULT_PROVIDER=QINIU_S3 但未配置 QINIU_ACCESS_KEY / QINIU_SECRET_KEY',
      )
    }

    // LOCAL 模式：只配置了非机密项（如 Bucket），不注册七牛 Provider
    return undefined
  }

  if (bucket === undefined) {
    throw new StorageConfigurationError('已配置七牛 AK/SK，但缺少 QINIU_BUCKET（S3 空间名）')
  }

  if (region === undefined) {
    throw new StorageConfigurationError('已配置七牛 AK/SK，但缺少 QINIU_REGION')
  }

  if (endpoint === undefined) {
    throw new StorageConfigurationError('已配置七牛 AK/SK，但缺少 QINIU_ENDPOINT')
  }

  return {
    accessKey: assertCredential(accessKey, 'QINIU_ACCESS_KEY'),
    secretKey: assertCredential(secretKey, 'QINIU_SECRET_KEY'),
    bucket: assertBucketName(bucket),
    region: assertRegionName(region),
    endpoint: assertEndpoint(endpoint),
  }
}

/**
 * 从环境变量读取存储配置。
 *
 * 与项目其它配置保持一致：不引入 @nestjs/config，直接读 process.env。
 * LOCAL 模式不要求任何七牛变量；选择 QINIU_S3 时配置必须完整有效。
 */
export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const defaultProvider = parseDefaultProvider(env['STORAGE_DEFAULT_PROVIDER'])

  const rawRoot = env['STORAGE_LOCAL_ROOT']

  if (rawRoot !== undefined && rawRoot.trim() === '') {
    throw new StorageConfigurationError('STORAGE_LOCAL_ROOT 不能为空字符串')
  }

  const rawTempRoot = env['STORAGE_TEMP_ROOT']

  if (rawTempRoot !== undefined && rawTempRoot.trim() === '') {
    throw new StorageConfigurationError('STORAGE_TEMP_ROOT 不能为空字符串')
  }

  const qiniu = loadQiniuConfig(env, defaultProvider)

  const config: StorageConfig = {
    defaultProvider,
    localRoot: path.resolve(rawRoot?.trim() || DEFAULT_LOCAL_ROOT),
    tempRoot: path.resolve(rawTempRoot?.trim() || DEFAULT_TEMP_ROOT),
  }

  if (qiniu !== undefined) config.qiniu = qiniu

  return config
}
