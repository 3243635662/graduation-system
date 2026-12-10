import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import type { S3Client } from '@aws-sdk/client-s3'
import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LocalStorageProvider } from '../local/local-storage.provider.js'
import { StorageProviderRegistry } from '../storage-provider.registry.js'
import { StorageProviderSelector } from '../storage-provider.selector.js'
import type { StorageConfig } from '../storage.config.js'
import { loadStorageConfig } from '../storage.config.js'
import {
  StorageAccessDeniedError,
  StorageConfigurationError,
  StorageConflictError,
  StorageCredentialsError,
  StorageInvalidRangeError,
  StorageObjectNotFoundError,
  StorageProviderNotRegisteredError,
  StorageUnavailableError,
} from '../storage.errors.js'
import { StorageModule, QINIU_STORAGE_PROVIDER } from '../storage.module.js'
import { mapQiniuError } from './qiniu-error.mapper.js'
import { QiniuStorageProvider } from './qiniu-storage.provider.js'

const ACCESS_KEY = 'test-access-key'
const SECRET_KEY = 'test-secret-key-not-for-logs'

function storageConfig(overrides: Partial<StorageConfig> = {}): StorageConfig {
  return {
    defaultProvider: 'QINIU_S3',
    localRoot: path.join(os.tmpdir(), 'gs-qiniu-test-private'),
    tempRoot: path.join(os.tmpdir(), 'gs-qiniu-test-tmp'),
    qiniu: {
      accessKey: ACCESS_KEY,
      secretKey: SECRET_KEY,
      bucket: 'demo-bucket',
      region: 'cn-south-1',
      endpoint: 'https://s3.cn-south-1.qiniucs.com',
    },
    ...overrides,
  }
}

interface FakeCall {
  name: string
  input: Record<string, unknown>
}

type Handler = (name: string, input: Record<string, unknown>) => unknown

function createFakeClient(handler: Handler) {
  const calls: FakeCall[] = []

  const client = {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      calls.push({ name: command.constructor.name, input: command.input })

      return handler(command.constructor.name, command.input)
    },
  }

  return { client: client as unknown as S3Client, calls }
}

function createProvider(handler: Handler) {
  const fake = createFakeClient(handler)
  const provider = new QiniuStorageProvider(storageConfig(), fake.client)

  return { provider, calls: fake.calls }
}

async function collect(body: unknown): Promise<Buffer> {
  if (!(body instanceof Readable)) throw new Error('Body 不是 Readable')

  const chunks: Buffer[] = []

  for await (const chunk of body) chunks.push(Buffer.from(chunk))

  return Buffer.concat(chunks)
}

function sdkError(name: string, httpStatusCode?: number, message = name): Error {
  return Object.assign(new Error(message), {
    name,
    ...(httpStatusCode === undefined ? {} : { $metadata: { httpStatusCode } }),
  })
}

function factory(content: string | Buffer) {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content)

  return () => Readable.from([buffer])
}

function brokenStream() {
  return new Readable({
    read() {
      this.destroy(new Error('client aborted'))
    },
  })
}

describe('loadStorageConfig（七牛）', () => {
  it('完整配置被正确解析，QINIU 作为 QINIU_S3 别名', () => {
    const loaded = loadStorageConfig({
      STORAGE_DEFAULT_PROVIDER: 'qiniu',
      QINIU_ACCESS_KEY: ACCESS_KEY,
      QINIU_SECRET_KEY: SECRET_KEY,
      QINIU_BUCKET: 'demo-bucket',
      QINIU_REGION: 'cn-south-1',
      QINIU_ENDPOINT: 'https://s3.cn-south-1.qiniucs.com/',
    })

    expect(loaded.defaultProvider).toBe('QINIU_S3')
    expect(loaded.qiniu).toEqual({
      accessKey: ACCESS_KEY,
      secretKey: SECRET_KEY,
      bucket: 'demo-bucket',
      region: 'cn-south-1',
      endpoint: 'https://s3.cn-south-1.qiniucs.com',
    })
  })

  it('未配置七牛时 LOCAL 模式正常加载且不注册七牛', () => {
    const loaded = loadStorageConfig({})

    expect(loaded.defaultProvider).toBe('LOCAL')
    expect(loaded.qiniu).toBeUndefined()
  })

  it('只有非机密变量时 LOCAL 模式仍可启动', () => {
    const loaded = loadStorageConfig({ QINIU_BUCKET: 'demo-bucket' })

    expect(loaded.defaultProvider).toBe('LOCAL')
    expect(loaded.qiniu).toBeUndefined()
  })

  it('选择 QINIU_S3 但完全未配置时明确失败', () => {
    expect(() => loadStorageConfig({ STORAGE_DEFAULT_PROVIDER: 'QINIU_S3' })).toThrow(
      StorageConfigurationError,
    )
  })

  it('选择 QINIU_S3 但缺少 AK/SK 时明确失败，不回退 LOCAL', () => {
    expect(() =>
      loadStorageConfig({
        STORAGE_DEFAULT_PROVIDER: 'QINIU_S3',
        QINIU_BUCKET: 'demo-bucket',
        QINIU_REGION: 'cn-south-1',
        QINIU_ENDPOINT: 'https://s3.cn-south-1.qiniucs.com',
      }),
    ).toThrow(StorageConfigurationError)
  })

  it('已配置 AK/SK 但缺少 Bucket / Region / Endpoint 时明确失败', () => {
    const base = { QINIU_ACCESS_KEY: ACCESS_KEY, QINIU_SECRET_KEY: SECRET_KEY }

    expect(() => loadStorageConfig(base)).toThrow(StorageConfigurationError)
    expect(() =>
      loadStorageConfig({ ...base, QINIU_BUCKET: 'demo-bucket', QINIU_REGION: 'cn-south-1' }),
    ).toThrow(StorageConfigurationError)
    expect(() =>
      loadStorageConfig({
        ...base,
        QINIU_BUCKET: 'demo-bucket',
        QINIU_ENDPOINT: 'https://x.qiniucs.com',
      }),
    ).toThrow(StorageConfigurationError)
  })

  it('Endpoint 必须是 https 裸地址，不得带路径/查询串/凭证', () => {
    const base = {
      QINIU_ACCESS_KEY: ACCESS_KEY,
      QINIU_SECRET_KEY: SECRET_KEY,
      QINIU_BUCKET: 'demo-bucket',
      QINIU_REGION: 'cn-south-1',
    }

    expect(() =>
      loadStorageConfig({ ...base, QINIU_ENDPOINT: 'http://s3.cn-south-1.qiniucs.com' }),
    ).toThrow(StorageConfigurationError)
    expect(() =>
      loadStorageConfig({ ...base, QINIU_ENDPOINT: 'https://s3.cn-south-1.qiniucs.com/bucket' }),
    ).toThrow(StorageConfigurationError)
    expect(() =>
      loadStorageConfig({ ...base, QINIU_ENDPOINT: 'https://s3.cn-south-1.qiniucs.com?x=1' }),
    ).toThrow(StorageConfigurationError)
    expect(() =>
      loadStorageConfig({ ...base, QINIU_ENDPOINT: 'https://ak:sk@s3.cn-south-1.qiniucs.com' }),
    ).toThrow(StorageConfigurationError)
  })

  it('Bucket 与 Region 非法时明确失败', () => {
    const base = {
      QINIU_ACCESS_KEY: ACCESS_KEY,
      QINIU_SECRET_KEY: SECRET_KEY,
      QINIU_ENDPOINT: 'https://s3.cn-south-1.qiniucs.com',
      QINIU_REGION: 'cn-south-1',
    }

    expect(() => loadStorageConfig({ ...base, QINIU_BUCKET: 'Demo_Bucket' })).toThrow(
      StorageConfigurationError,
    )
    expect(() => loadStorageConfig({ ...base, QINIU_BUCKET: '-bad' })).toThrow(
      StorageConfigurationError,
    )
    expect(() =>
      loadStorageConfig({ ...base, QINIU_BUCKET: 'demo-bucket', QINIU_REGION: 'cn south 1' }),
    ).toThrow(StorageConfigurationError)
  })

  it('未知的默认 Provider 被拒绝', () => {
    expect(() => loadStorageConfig({ STORAGE_DEFAULT_PROVIDER: 'R2' })).toThrow(
      StorageConfigurationError,
    )
  })
})

describe('QiniuStorageProvider', () => {
  it('provider 字段与位置信息来自配置', () => {
    const { provider } = createProvider(() => ({}))

    expect(provider.provider).toBe('QINIU_S3')
    expect(provider.bucketName).toBe('demo-bucket')
    expect(provider.region).toBe('cn-south-1')
  })

  it('缺少七牛配置时构造失败', () => {
    expect(() => new QiniuStorageProvider({ ...storageConfig(), qiniu: undefined })).toThrow(
      StorageConfigurationError,
    )
  })

  it('PutObject 成功：使用新流、带 ContentLength/ContentType 并返回去引号 ETag', async () => {
    const { provider, calls } = createProvider(async (name, input) => {
      if (name === 'PutObjectCommand') {
        await collect(input['Body'])
        return { ETag: '"abc123"' }
      }

      throw new Error(`unexpected ${name}`)
    })

    const meta = await provider.putObject({
      key: 'general_attachment/2026/12/a.txt',
      streamFactory: factory('hello storage'),
      sizeBytes: 13,
      contentType: 'text/plain',
      sha256: 'ignored',
    })

    expect(meta).toEqual({
      key: 'general_attachment/2026/12/a.txt',
      sizeBytes: 13,
      etag: 'abc123',
    })
    expect(calls[0]?.input['Bucket']).toBe('demo-bucket')
    expect(calls[0]?.input['ContentLength']).toBe(13)
    expect(calls[0]?.input['ContentType']).toBe('text/plain')
    expect(calls[0]?.input['IfNoneMatch']).toBeUndefined()
  })

  it('PutObject 传 ifNoneMatch 时发送条件写请求头', async () => {
    const { provider, calls } = createProvider(async (name, input) => {
      if (name === 'PutObjectCommand') {
        await collect(input['Body'])
        return { ETag: 'x' }
      }

      throw new Error(`unexpected ${name}`)
    })

    await provider.putObject({
      key: 'a/b.txt',
      streamFactory: factory('abc'),
      sizeBytes: 3,
      contentType: 'text/plain',
      ifNoneMatch: true,
    })

    expect(calls[0]?.input['IfNoneMatch']).toBe('*')
  })

  it('PutObject 流异常映射为 StorageUnavailableError，不泄漏凭证', async () => {
    const { provider } = createProvider(async (name, input) => {
      if (name === 'PutObjectCommand') {
        await collect(input['Body'])
        return {}
      }

      throw new Error(`unexpected ${name}`)
    })

    const error = await provider
      .putObject({
        key: 'a/b.txt',
        streamFactory: brokenStream,
        sizeBytes: 3,
        contentType: 'text/plain',
      })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(StorageUnavailableError)
    expect((error as Error).message).not.toContain(SECRET_KEY)
  })

  it('PutObject 远端 5xx 会用新流重试一次后失败', async () => {
    const streamFactory = vi.fn(factory('abc'))

    const { provider, calls } = createProvider(async (name, input) => {
      if (name === 'PutObjectCommand') {
        await collect(input['Body'])
        throw sdkError('InternalError', 500)
      }

      throw new Error(`unexpected ${name}`)
    })

    await expect(
      provider.putObject({
        key: 'a/b.txt',
        streamFactory,
        sizeBytes: 3,
        contentType: 'text/plain',
      }),
    ).rejects.toBeInstanceOf(StorageUnavailableError)

    expect(streamFactory).toHaveBeenCalledTimes(2)
    expect(calls.filter((call) => call.name === 'PutObjectCommand')).toHaveLength(2)
  })

  it('PutObject 412 映射为冲突且不重试', async () => {
    const streamFactory = vi.fn(factory('abc'))

    const { provider } = createProvider(async (name, input) => {
      if (name === 'PutObjectCommand') {
        await collect(input['Body'])
        throw sdkError('PreconditionFailed', 412)
      }

      throw new Error(`unexpected ${name}`)
    })

    await expect(
      provider.putObject({
        key: 'a/b.txt',
        streamFactory,
        sizeBytes: 3,
        contentType: 'text/plain',
        ifNoneMatch: true,
      }),
    ).rejects.toBeInstanceOf(StorageConflictError)

    expect(streamFactory).toHaveBeenCalledTimes(1)
  })

  it('PutObject 实际字节数与声明不一致时报错并撤销', async () => {
    const { provider, calls } = createProvider(async (name, input) => {
      if (name === 'PutObjectCommand') {
        await collect(input['Body'])
        return { ETag: 'e' }
      }

      if (name === 'DeleteObjectCommand') return {}

      throw new Error(`unexpected ${name}`)
    })

    await expect(
      provider.putObject({
        key: 'a/b.txt',
        streamFactory: factory('abc'),
        sizeBytes: 10,
        contentType: 'text/plain',
      }),
    ).rejects.toThrow(/写入字节数与声明不一致/)

    expect(calls.some((call) => call.name === 'DeleteObjectCommand')).toBe(true)
  })

  it('GetObject 成功返回完整流与元数据', async () => {
    const { provider, calls } = createProvider((name) => {
      if (name === 'GetObjectCommand') {
        return {
          Body: Readable.from([Buffer.from('hello')]),
          ContentLength: 5,
          ContentType: 'text/plain',
          ETag: '"e1"',
          LastModified: new Date('2026-01-01T00:00:00Z'),
        }
      }

      throw new Error(`unexpected ${name}`)
    })

    const result = await provider.getObject({ key: 'a/b.txt' })

    expect(result.partial).toBe(false)
    expect(result.totalSize).toBe(5)
    expect(result.contentLength).toBe(5)
    expect(result.contentRange).toBeUndefined()
    expect(result.contentType).toBe('text/plain')
    expect(result.etag).toBe('e1')
    expect((await collect(result.stream)).toString('utf8')).toBe('hello')
    expect(calls[0]?.input['Range']).toBeUndefined()
  })

  it('GetObject Range 返回 206 语义', async () => {
    const { provider, calls } = createProvider((name) => {
      if (name === 'HeadObjectCommand') return { ContentLength: 10 }

      if (name === 'GetObjectCommand') {
        return {
          Body: Readable.from([Buffer.from('234')]),
          ContentLength: 3,
          ContentRange: 'bytes 2-4/10',
          ContentType: 'text/plain',
        }
      }

      throw new Error(`unexpected ${name}`)
    })

    const result = await provider.getObject({ key: 'a/b.txt', range: { start: 2, end: 4 } })

    expect(result.partial).toBe(true)
    expect(result.totalSize).toBe(10)
    expect(result.contentLength).toBe(3)
    expect(result.contentRange).toBe('bytes 2-4/10')
    expect((await collect(result.stream)).toString('utf8')).toBe('234')
    expect(calls[1]?.input['Range']).toBe('bytes=2-4')
  })

  it('Range end 越界截断后发请求', async () => {
    const { provider, calls } = createProvider((name) => {
      if (name === 'HeadObjectCommand') return { ContentLength: 10 }

      if (name === 'GetObjectCommand') {
        return {
          Body: Readable.from([Buffer.from('89')]),
          ContentLength: 2,
          ContentRange: 'bytes 8-9/10',
        }
      }

      throw new Error(`unexpected ${name}`)
    })

    const result = await provider.getObject({ key: 'a/b.txt', range: { start: 8, end: 100 } })

    expect(result.contentRange).toBe('bytes 8-9/10')
    expect(calls[1]?.input['Range']).toBe('bytes=8-9')
  })

  it('Range 非法时在发请求前抛 416 语义错误', async () => {
    const { provider, calls } = createProvider((name) => {
      if (name === 'HeadObjectCommand') return { ContentLength: 10 }

      throw new Error(`unexpected ${name}`)
    })

    await expect(
      provider.getObject({ key: 'a/b.txt', range: { start: 10 } }),
    ).rejects.toBeInstanceOf(StorageInvalidRangeError)

    expect(calls.some((call) => call.name === 'GetObjectCommand')).toBe(false)
  })

  it('服务端忽略 Range 时降级为 Provider 内切片', async () => {
    const { provider } = createProvider((name) => {
      if (name === 'HeadObjectCommand') return { ContentLength: 10 }

      if (name === 'GetObjectCommand') {
        // 没有 ContentRange：说明服务端返回了全量 200
        return { Body: Readable.from([Buffer.from('0123456789')]), ContentLength: 10 }
      }

      throw new Error(`unexpected ${name}`)
    })

    const result = await provider.getObject({ key: 'a/b.txt', range: { start: 2, end: 4 } })

    expect(result.partial).toBe(true)
    expect(result.totalSize).toBe(10)
    expect(result.contentLength).toBe(3)
    expect(result.contentRange).toBe('bytes 2-4/10')
    expect((await collect(result.stream)).toString('utf8')).toBe('234')
  })

  it('GetObject 对象不存在抛 StorageObjectNotFoundError', async () => {
    const { provider } = createProvider((name) => {
      if (name === 'GetObjectCommand') throw sdkError('NoSuchKey', 404)

      throw new Error(`unexpected ${name}`)
    })

    await expect(provider.getObject({ key: 'missing.txt' })).rejects.toBeInstanceOf(
      StorageObjectNotFoundError,
    )
  })

  it('GetObject Range 时 Head 返回 null 视为对象不存在', async () => {
    const { provider } = createProvider((name) => {
      if (name === 'HeadObjectCommand') throw sdkError('NotFound', 404)

      throw new Error(`unexpected ${name}`)
    })

    await expect(
      provider.getObject({ key: 'missing.txt', range: { start: 0 } }),
    ).rejects.toBeInstanceOf(StorageObjectNotFoundError)
  })

  it('HeadObject 成功返回大小、ETag 与修改时间', async () => {
    const lastModified = new Date('2026-02-03T04:05:06Z')

    const { provider } = createProvider((name) => {
      if (name === 'HeadObjectCommand') {
        return { ContentLength: 42, ETag: '"etag-42"', LastModified: lastModified }
      }

      throw new Error(`unexpected ${name}`)
    })

    await expect(provider.headObject('a/b.txt')).resolves.toEqual({
      key: 'a/b.txt',
      sizeBytes: 42,
      etag: 'etag-42',
      lastModified,
    })
  })

  it('HeadObject 对象不存在返回 null，权限错误继续抛出', async () => {
    const notFound = createProvider((name) => {
      if (name === 'HeadObjectCommand') throw sdkError('NoSuchKey', 404)

      throw new Error(`unexpected ${name}`)
    })

    await expect(notFound.provider.headObject('missing.txt')).resolves.toBeNull()

    const denied = createProvider((name) => {
      if (name === 'HeadObjectCommand') throw sdkError('AccessDenied', 403)
      throw new Error(`unexpected ${name}`)
    })

    await expect(denied.provider.headObject('a/b.txt')).rejects.toBeInstanceOf(
      StorageAccessDeniedError,
    )
  })

  it('DeleteObject 成功且对不存在的对象保持幂等', async () => {
    const { provider } = createProvider((name) => {
      if (name === 'DeleteObjectCommand') return {}
      throw new Error(`unexpected ${name}`)
    })

    await expect(provider.deleteObject('a/b.txt')).resolves.toBeUndefined()

    const missing = createProvider((name) => {
      if (name === 'DeleteObjectCommand') throw sdkError('NoSuchKey', 404)
      throw new Error(`unexpected ${name}`)
    })

    await expect(missing.provider.deleteObject('missing.txt')).resolves.toBeUndefined()
  })

  it('DeleteObject 权限错误不会被当成删除成功', async () => {
    const { provider } = createProvider((name) => {
      if (name === 'DeleteObjectCommand') throw sdkError('AccessDenied', 403)
      throw new Error(`unexpected ${name}`)
    })

    await expect(provider.deleteObject('a/b.txt')).rejects.toBeInstanceOf(StorageAccessDeniedError)
  })

  it('按文件记录的 Bucket 读取，region 不一致时明确失败', async () => {
    const { provider, calls } = createProvider((name) => {
      if (name === 'HeadObjectCommand') return { ContentLength: 1 }
      if (name === 'GetObjectCommand')
        return { Body: Readable.from([Buffer.from('x')]), ContentLength: 1 }
      throw new Error(`unexpected ${name}`)
    })

    await provider.getObject({
      key: 'a/b.txt',
      location: { bucketName: 'historical-bucket', region: 'cn-south-1' },
    })

    expect(calls[0]?.input['Bucket']).toBe('historical-bucket')

    await expect(
      provider.getObject({
        key: 'a/b.txt',
        location: { bucketName: 'historical-bucket', region: 'cn-east-1' },
      }),
    ).rejects.toBeInstanceOf(StorageConfigurationError)
  })

  it('不提供预签名或公开 URL 能力', () => {
    const { provider } = createProvider(() => ({}))

    expect('createPresignedGetUrl' in provider).toBe(false)
    expect('createPresignedPutUrl' in provider).toBe(false)
    expect(JSON.stringify(provider.bucketName)).not.toContain('http')
  })
})

describe('mapQiniuError', () => {
  it('凭证错误映射为 StorageCredentialsError', () => {
    expect(mapQiniuError(sdkError('InvalidAccessKeyId', 403), 'putObject', 'k')).toBeInstanceOf(
      StorageCredentialsError,
    )
    expect(mapQiniuError(sdkError('SignatureDoesNotMatch', 403), 'putObject', 'k')).toBeInstanceOf(
      StorageCredentialsError,
    )
  })

  it('对象不存在与权限错误严格区分', () => {
    expect(mapQiniuError(sdkError('NoSuchKey', 404), 'getObject', 'k')).toBeInstanceOf(
      StorageObjectNotFoundError,
    )
    expect(mapQiniuError(sdkError('AccessDenied', 403), 'deleteObject', 'k')).toBeInstanceOf(
      StorageAccessDeniedError,
    )
  })

  it('412 映射为冲突，Bucket 不存在映射为配置错误', () => {
    expect(mapQiniuError(sdkError('PreconditionFailed', 412), 'putObject', 'k')).toBeInstanceOf(
      StorageConflictError,
    )
    expect(mapQiniuError(sdkError('NoSuchBucket', 404), 'putObject', 'k')).toBeInstanceOf(
      StorageConfigurationError,
    )
  })

  it('5xx、限流与网络错误映射为 StorageUnavailableError', () => {
    expect(mapQiniuError(sdkError('InternalError', 503), 'getObject', 'k')).toBeInstanceOf(
      StorageUnavailableError,
    )
    expect(mapQiniuError(sdkError('SlowDown', 503), 'putObject', 'k')).toBeInstanceOf(
      StorageUnavailableError,
    )
    expect(
      mapQiniuError(Object.assign(new Error('socket'), { code: 'ETIMEDOUT' }), 'getObject', 'k'),
    ).toBeInstanceOf(StorageUnavailableError)
  })

  it('错误信息不包含凭证', () => {
    const mapped = mapQiniuError(
      sdkError('InvalidAccessKeyId', 403, `bad key ${SECRET_KEY}`),
      'putObject',
      'k',
    )

    expect(mapped.message).not.toContain(SECRET_KEY)
    expect(mapped.message).not.toContain(ACCESS_KEY)
  })
})

describe('Provider 注册与选择', () => {
  const originalEnv = { ...process.env }

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key]
    }

    Object.assign(process.env, originalEnv)
  })

  it('LOCAL 模式只注册 LOCAL', async () => {
    delete process.env['STORAGE_DEFAULT_PROVIDER']
    delete process.env['QINIU_ACCESS_KEY']
    delete process.env['QINIU_SECRET_KEY']
    delete process.env['QINIU_BUCKET']
    delete process.env['QINIU_REGION']
    delete process.env['QINIU_ENDPOINT']

    const moduleRef = await Test.createTestingModule({ imports: [StorageModule] }).compile()

    try {
      expect(moduleRef.get(StorageProviderRegistry).list()).toEqual(['LOCAL'])
      expect(moduleRef.get(QINIU_STORAGE_PROVIDER)).toBeNull()
    } finally {
      await moduleRef.close()
    }
  })

  it('七牛配置有效时注册两个 Provider，默认切换不影响历史文件选择', async () => {
    process.env['STORAGE_DEFAULT_PROVIDER'] = 'QINIU_S3'
    process.env['QINIU_ACCESS_KEY'] = ACCESS_KEY
    process.env['QINIU_SECRET_KEY'] = SECRET_KEY
    process.env['QINIU_BUCKET'] = 'demo-bucket'
    process.env['QINIU_REGION'] = 'cn-south-1'
    process.env['QINIU_ENDPOINT'] = 'https://s3.cn-south-1.qiniucs.com'

    const moduleRef = await Test.createTestingModule({ imports: [StorageModule] }).compile()

    try {
      const registry = moduleRef.get(StorageProviderRegistry)
      const selector = moduleRef.get(StorageProviderSelector)
      const qiniu = moduleRef.get<QiniuStorageProvider | null>(QINIU_STORAGE_PROVIDER)

      expect(registry.list().toSorted()).toEqual(['LOCAL', 'QINIU_S3'])
      expect(qiniu).toBeInstanceOf(QiniuStorageProvider)

      const local = moduleRef.get(LocalStorageProvider)

      // 默认 Provider 是 QINIU_S3，但历史 LOCAL 文件仍走 LOCAL
      expect(selector.selectByFile({ provider: 'LOCAL' })).toBe(local)
      expect(selector.selectByFile({ provider: 'QINIU_S3' })).toBe(qiniu)
      expect(selector.select('QINIU_S3')).toBe(qiniu)
    } finally {
      await moduleRef.close()
    }
  })

  it('未注册的 Provider 明确报错，不静默回退', () => {
    const registry = new StorageProviderRegistry()
    const local = new LocalStorageProvider(
      storageConfig({ defaultProvider: 'LOCAL', qiniu: undefined }),
    )
    registry.register(local)

    const selector = new StorageProviderSelector(registry)

    expect(selector.selectByFile({ provider: 'LOCAL' })).toBe(local)
    expect(() => selector.selectByFile({ provider: 'QINIU_S3' })).toThrow(
      StorageProviderNotRegisteredError,
    )
  })
})
