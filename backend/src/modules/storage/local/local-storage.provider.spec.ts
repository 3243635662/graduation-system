import * as fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { StorageProviderRegistry } from '../storage-provider.registry.js'
import { StorageProviderSelector } from '../storage-provider.selector.js'
import { parseHttpRangeHeader } from '../storage-range.util.js'
import { toSizeBytesString } from '../storage-size.util.js'
import type { StorageConfig } from '../storage.config.js'
import { loadStorageConfig } from '../storage.config.js'
import {
  StorageConfigurationError,
  StorageConflictError,
  StorageInvalidKeyError,
  StorageInvalidRangeError,
  StorageObjectNotFoundError,
  StorageProviderNotRegisteredError,
  StorageSizeMismatchError,
  StorageUnavailableError,
} from '../storage.errors.js'
import { StorageModule } from '../storage.module.js'
import { LocalStorageProvider } from './local-storage.provider.js'

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk))
  }

  return Buffer.concat(chunks)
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

function config(localRoot: string): StorageConfig {
  return {
    defaultProvider: 'LOCAL',
    localRoot,
    tempRoot: path.join(path.dirname(localRoot), 'upload-tmp'),
  }
}

describe('LocalStorageProvider', () => {
  let root: string
  let provider: LocalStorageProvider

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'gs-local-storage-'))
    provider = new LocalStorageProvider(config(root))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('provider 字段为 LOCAL', () => {
    expect(provider.provider).toBe('LOCAL')
  })

  it('正常写入后可 headObject 并读取完整内容', async () => {
    const key = 'thesis/2026/12/aaaaaaaa.txt'
    const content = 'hello storage'
    const size = Buffer.byteLength(content)

    const meta = await provider.putObject({
      key,
      streamFactory: factory(content),
      sizeBytes: size,
      contentType: 'text/plain',
    })

    expect(meta.key).toBe(key)
    expect(meta.sizeBytes).toBe(size)

    const head = await provider.headObject(key)
    expect(head?.sizeBytes).toBe(size)

    const read = await provider.getObject({ key })
    expect(read.partial).toBe(false)
    expect(read.totalSize).toBe(size)
    expect(read.contentLength).toBe(size)
    expect((await readAll(read.stream)).toString('utf8')).toBe(content)
  })

  it('headObject 对不存在对象返回 null，getObject 抛 NotFound', async () => {
    const key = 'thesis/2026/12/missing.txt'

    await expect(provider.headObject(key)).resolves.toBeNull()
    await expect(provider.getObject({ key })).rejects.toBeInstanceOf(StorageObjectNotFoundError)
  })

  it('删除成功且重复删除幂等', async () => {
    const key = 'temp/2026/12/delete.txt'

    await provider.putObject({
      key,
      streamFactory: factory('data'),
      sizeBytes: 4,
      contentType: 'text/plain',
    })

    await provider.deleteObject(key)
    await expect(provider.deleteObject(key)).resolves.toBeUndefined()
    await expect(provider.headObject(key)).resolves.toBeNull()
  })

  it('同名 objectKey 不覆盖，返回冲突', async () => {
    const key = 'thesis/2026/12/conflict.txt'

    await provider.putObject({
      key,
      streamFactory: factory('first'),
      sizeBytes: 5,
      contentType: 'text/plain',
    })

    await expect(
      provider.putObject({
        key,
        streamFactory: factory('second'),
        sizeBytes: 6,
        contentType: 'text/plain',
      }),
    ).rejects.toBeInstanceOf(StorageConflictError)

    const read = await provider.getObject({ key })
    expect((await readAll(read.stream)).toString('utf8')).toBe('first')
  })

  it('并发写入同一 objectKey 只有一个成功', async () => {
    const key = 'thesis/2026/12/concurrent.txt'

    const results = await Promise.allSettled([
      provider.putObject({
        key,
        streamFactory: factory('a'),
        sizeBytes: 1,
        contentType: 'text/plain',
      }),
      provider.putObject({
        key,
        streamFactory: factory('b'),
        sizeBytes: 1,
        contentType: 'text/plain',
      }),
    ])

    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')

    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toBeInstanceOf(StorageConflictError)
  })

  it.each([
    '../outside.txt',
    'a/../../outside.txt',
    '/etc/passwd',
    'C:/windows/x.txt',
    'a\\b.txt',
    'a//b.txt',
    'a/./b.txt',
    'UPPER/x.txt',
    '.hidden/x.txt',
  ])('拒绝非法 objectKey：%s', async (key) => {
    await expect(
      provider.putObject({
        key,
        streamFactory: factory('x'),
        sizeBytes: 1,
        contentType: 'text/plain',
      }),
    ).rejects.toBeInstanceOf(StorageInvalidKeyError)
  })

  it('拒绝通过符号链接逃逸根目录', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'gs-outside-'))
    const linkPath = path.join(root, 'linked')

    try {
      await fs.symlink(outside, linkPath, 'junction')
    } catch {
      // 平台不支持创建符号链接时跳过该用例
      await fs.rm(outside, { recursive: true, force: true })
      return
    }

    try {
      await expect(
        provider.putObject({
          key: 'linked/file.txt',
          streamFactory: factory('x'),
          sizeBytes: 1,
          contentType: 'text/plain',
        }),
      ).rejects.toBeInstanceOf(StorageInvalidKeyError)
    } finally {
      await fs.rm(outside, { recursive: true, force: true })
    }
  })

  it('写入中断时抛错并清理临时文件', async () => {
    const key = 'thesis/2026/12/broken.txt'

    await expect(
      provider.putObject({
        key,
        streamFactory: brokenStream,
        sizeBytes: 10,
        contentType: 'text/plain',
      }),
    ).rejects.toBeInstanceOf(StorageUnavailableError)

    const directory = path.join(root, 'thesis/2026/12')
    const entries = await fs.readdir(directory)
    expect(entries.filter((name) => name.endsWith('.tmp'))).toHaveLength(0)
    await expect(provider.headObject(key)).resolves.toBeNull()
  })

  it('实际字节数与声明不一致时报错并清理', async () => {
    const key = 'thesis/2026/12/mismatch.txt'

    await expect(
      provider.putObject({
        key,
        streamFactory: factory('abc'),
        sizeBytes: 99,
        contentType: 'text/plain',
      }),
    ).rejects.toBeInstanceOf(StorageSizeMismatchError)

    const directory = path.join(root, 'thesis/2026/12')
    const entries = await fs.readdir(directory)
    expect(entries.filter((name) => name.endsWith('.tmp'))).toHaveLength(0)
    await expect(provider.headObject(key)).resolves.toBeNull()
  })

  it('原子发布失败时清理临时文件', async () => {
    class FailingPublishProvider extends LocalStorageProvider {
      protected override async publish(): Promise<void> {
        throw new Error('publish failed')
      }
    }

    const failing = new FailingPublishProvider(config(root))
    const key = 'thesis/2026/12/publish.txt'

    await expect(
      failing.putObject({
        key,
        streamFactory: factory('data'),
        sizeBytes: 4,
        contentType: 'text/plain',
      }),
    ).rejects.toThrow('publish failed')

    const directory = path.join(root, 'thesis/2026/12')
    const entries = await fs.readdir(directory)
    expect(entries.filter((name) => name.endsWith('.tmp'))).toHaveLength(0)
    await expect(failing.headObject(key)).resolves.toBeNull()
  })

  describe('硬链接不可用时的降级发布', () => {
    class NoHardLinkProvider extends LocalStorageProvider {
      protected override async link(): Promise<void> {
        throw Object.assign(new Error('hard link unsupported'), { code: 'EPERM' })
      }
    }

    it('目标不存在时通过 wx 独占创建成功发布', async () => {
      const fallback = new NoHardLinkProvider(config(root))
      const key = 'fallback/2026/12/ok.txt'
      const content = 'fallback-content'

      const meta = await fallback.putObject({
        key,
        streamFactory: factory(content),
        sizeBytes: content.length,
        contentType: 'text/plain',
      })

      expect(meta.sizeBytes).toBe(content.length)

      const read = await fallback.getObject({ key })
      expect((await readAll(read.stream)).toString('utf8')).toBe(content)
    })

    it('目标已存在时降级路径返回冲突且不覆盖', async () => {
      const fallback = new NoHardLinkProvider(config(root))
      const key = 'fallback/2026/12/exists.txt'
      const target = path.join(root, key)

      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, 'original')

      await expect(
        fallback.putObject({
          key,
          streamFactory: factory('new-content'),
          sizeBytes: 11,
          contentType: 'text/plain',
        }),
      ).rejects.toBeInstanceOf(StorageConflictError)

      expect(await fs.readFile(target, 'utf8')).toBe('original')
    })

    it('降级复制中途异常时清理本次创建的不完整目标文件', async () => {
      class MidCopyFailureProvider extends NoHardLinkProvider {
        protected override async writeFromTemp(handle: FileHandle): Promise<void> {
          await handle.write(Buffer.from('partial'))
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
        }
      }

      const failing = new MidCopyFailureProvider(config(root))
      const key = 'fallback/2026/12/mid-copy.txt'
      const target = path.join(root, key)

      await expect(
        failing.putObject({
          key,
          streamFactory: factory('payload'),
          sizeBytes: 7,
          contentType: 'text/plain',
        }),
      ).rejects.toBeInstanceOf(StorageUnavailableError)

      // 实际文件系统状态：目标不存在，且没有遗留 .tmp
      await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })

      const entries = await fs.readdir(path.dirname(target))
      expect(entries.filter((name) => name.endsWith('.tmp'))).toHaveLength(0)
    })

    it('降级路径并发写入同一 key 只有一个成功', async () => {
      const fallback = new NoHardLinkProvider(config(root))
      const key = 'fallback/2026/12/concurrent.txt'

      const results = await Promise.allSettled([
        fallback.putObject({
          key,
          streamFactory: factory('a'),
          sizeBytes: 1,
          contentType: 'text/plain',
        }),
        fallback.putObject({
          key,
          streamFactory: factory('b'),
          sizeBytes: 1,
          contentType: 'text/plain',
        }),
      ])

      const fulfilled = results.filter((result) => result.status === 'fulfilled')
      const rejected = results.filter((result) => result.status === 'rejected')

      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      expect(rejected[0].reason).toBeInstanceOf(StorageConflictError)

      // 失败方不得删除成功方已发布的文件
      const published = await fs.readFile(path.join(root, key), 'utf8')
      expect(['a', 'b']).toContain(published)
    })
  })

  it('Range 正常读取返回 206 语义', async () => {
    const key = 'thesis/2026/12/range.txt'
    const content = '0123456789'

    await provider.putObject({
      key,
      streamFactory: factory(content),
      sizeBytes: content.length,
      contentType: 'text/plain',
    })

    const read = await provider.getObject({ key, range: { start: 2, end: 4 } })

    expect(read.partial).toBe(true)
    expect(read.totalSize).toBe(10)
    expect(read.contentLength).toBe(3)
    expect(read.contentRange).toBe('bytes 2-4/10')
    expect((await readAll(read.stream)).toString('utf8')).toBe('234')
  })

  it('Range end 越界截断到 totalSize - 1', async () => {
    const key = 'thesis/2026/12/range-clamp.txt'
    const content = '0123456789'

    await provider.putObject({
      key,
      streamFactory: factory(content),
      sizeBytes: content.length,
      contentType: 'text/plain',
    })

    const read = await provider.getObject({ key, range: { start: 8, end: 100 } })

    expect(read.partial).toBe(true)
    expect(read.contentLength).toBe(2)
    expect(read.contentRange).toBe('bytes 8-9/10')
    expect((await readAll(read.stream)).toString('utf8')).toBe('89')
  })

  it('Range start 越界或 start > end 返回 416 语义错误', async () => {
    const key = 'thesis/2026/12/range-invalid.txt'

    await provider.putObject({
      key,
      streamFactory: factory('0123456789'),
      sizeBytes: 10,
      contentType: 'text/plain',
    })

    await expect(provider.getObject({ key, range: { start: 10 } })).rejects.toBeInstanceOf(
      StorageInvalidRangeError,
    )
    await expect(provider.getObject({ key, range: { start: 9, end: 8 } })).rejects.toBeInstanceOf(
      StorageInvalidRangeError,
    )
  })

  it('开放区间 bytes=start- 读取到末尾', () => {
    expect(parseHttpRangeHeader('bytes=5-', 10)).toEqual({ start: 5, end: 9 })
  })

  it('多段 Range 返回 416 语义错误', () => {
    expect(() => parseHttpRangeHeader('bytes=0-1,3-4', 10)).toThrow(StorageInvalidRangeError)
  })

  it('HTTP Range 的 end 越界同样被截断', async () => {
    const key = 'thesis/2026/12/http-range.txt'

    await provider.putObject({
      key,
      streamFactory: factory('0123456789'),
      sizeBytes: 10,
      contentType: 'text/plain',
    })

    const range = parseHttpRangeHeader('bytes=0-999', 10)

    const read = await provider.getObject({ key, range })

    expect(read.contentLength).toBe(10)
    expect(read.contentRange).toBe('bytes 0-9/10')
  })

  it('空文件无 Range 返回 200 空流，Range 返回 416', async () => {
    const key = 'thesis/2026/12/empty.txt'

    await provider.putObject({
      key,
      streamFactory: factory(''),
      sizeBytes: 0,
      contentType: 'text/plain',
    })

    const read = await provider.getObject({ key })

    expect(read.totalSize).toBe(0)
    expect(read.contentLength).toBe(0)
    expect(read.partial).toBe(false)
    expect((await readAll(read.stream)).length).toBe(0)

    await expect(provider.getObject({ key, range: { start: 0 } })).rejects.toBeInstanceOf(
      StorageInvalidRangeError,
    )
  })

  it('未注册的 Provider 在注册表中被拒绝', () => {
    const registry = new StorageProviderRegistry()
    registry.register(provider)

    expect(registry.get('LOCAL')).toBe(provider)
    expect(() => registry.get('QINIU_S3')).toThrow(StorageProviderNotRegisteredError)

    const selector = new StorageProviderSelector(registry)
    expect(selector.selectByFile({ provider: 'LOCAL' })).toBe(provider)
  })
})

describe('loadStorageConfig', () => {
  it('未配置时默认 LOCAL 与默认目录', () => {
    const loaded = loadStorageConfig({})

    expect(loaded.defaultProvider).toBe('LOCAL')
    expect(loaded.localRoot.endsWith(path.join('.data', 'private-files'))).toBe(true)
    expect(loaded.tempRoot.endsWith(path.join('.data', 'upload-tmp'))).toBe(true)
  })

  it('Phase 3 允许 QINIU_S3 作为默认 Provider，但配置不全时明确失败', () => {
    expect(() => loadStorageConfig({ STORAGE_DEFAULT_PROVIDER: 'QINIU_S3' })).toThrow(
      StorageConfigurationError,
    )
    expect(() => loadStorageConfig({ STORAGE_DEFAULT_PROVIDER: 'UNKNOWN' })).toThrow(
      StorageConfigurationError,
    )
  })

  it('显式空根目录视为配置错误', () => {
    expect(() => loadStorageConfig({ STORAGE_LOCAL_ROOT: '   ' })).toThrow(
      StorageConfigurationError,
    )
  })

  it('显式空暂存目录视为配置错误', () => {
    expect(() => loadStorageConfig({ STORAGE_TEMP_ROOT: '   ' })).toThrow(StorageConfigurationError)
  })
})

describe('toSizeBytesString', () => {
  it('BigInt / number / string 统一输出十进制字符串', () => {
    expect(toSizeBytesString(10n)).toBe('10')
    expect(toSizeBytesString(10)).toBe('10')
    expect(toSizeBytesString('10')).toBe('10')
  })

  it('拒绝负数与非法字符串', () => {
    expect(() => toSizeBytesString(-1n)).toThrow()
    expect(() => toSizeBytesString('1.5')).toThrow()
    expect(() => toSizeBytesString(-1)).toThrow()
  })
})

describe('StorageModule DI', () => {
  it('可装配 LocalStorageProvider、注册表与选择器', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [StorageModule] }).compile()

    try {
      expect(moduleRef.get(StorageProviderSelector)).toBeInstanceOf(StorageProviderSelector)
      expect(moduleRef.get(StorageProviderRegistry).list()).toEqual(['LOCAL'])
      expect(moduleRef.get(LocalStorageProvider).provider).toBe('LOCAL')
    } finally {
      await moduleRef.close()
    }
  })
})
