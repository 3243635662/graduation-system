/**
 * 七牛 Kodo 真实联调脚本（手动执行，绝不进入 CI / 单元测试）。
 *
 * 前置条件：
 * 1. backend/.env 已写入真实的 QINIU_ACCESS_KEY / QINIU_SECRET_KEY / QINIU_BUCKET；
 * 2. 显式设置 QINIU_INTEGRATION_TESTS=true 才会执行；
 * 3. Bucket 必须是私有空间（脚本不会设置任何 ACL）。
 *
 * 脚本只操作本次运行创建的 integration-tests/<uuid>/ 前缀，
 * 不列举、不删除 Bucket 中的其它对象。
 */
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { GetObjectCommand } from '@aws-sdk/client-s3'
import 'dotenv/config'

import {
  QiniuStorageProvider,
  createQiniuS3Client,
} from '../src/modules/storage/qiniu/qiniu-storage.provider.js'
import { loadStorageConfig } from '../src/modules/storage/storage.config.js'

const SAMPLE = Buffer.from(
  `graduation-system qiniu integration probe ${new Date().toISOString()} ` +
    'abcdefghijklmnopqrstuvwxyz0123456789',
  'utf8',
)

const RANGE_START = 10
const RANGE_END = 24

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []

  for await (const chunk of stream) chunks.push(Buffer.from(chunk))

  return Buffer.concat(chunks)
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`校验失败：${message}`)
}

async function main(): Promise<void> {
  if (process.env['QINIU_INTEGRATION_TESTS'] !== 'true') {
    console.log('已跳过：需要显式设置 QINIU_INTEGRATION_TESTS=true 才会访问真实七牛 Bucket')
    return
  }

  const config = loadStorageConfig()

  if (config.qiniu === undefined) {
    throw new Error('未读取到七牛配置，请检查 backend/.env 中的 QINIU_* 变量')
  }

  const provider = new QiniuStorageProvider(config)
  const client = createQiniuS3Client(config.qiniu)
  const key = `integration-tests/${randomUUID()}/probe.txt`
  const expectedSha = sha256(SAMPLE)

  console.log(`测试前缀：integration-tests/  key=${key}`)
  console.log(`Bucket=${provider.bucketName} Region=${provider.region}`)

  try {
    const put = await provider.putObject({
      key,
      streamFactory: () => Readable.from([SAMPLE]),
      sizeBytes: SAMPLE.length,
      contentType: 'text/plain; charset=utf-8',
      sha256: expectedSha,
      ifNoneMatch: true,
    })

    console.log(`1. PutObject 成功 size=${put.sizeBytes} etag=${put.etag ?? '(无)'}`)

    const head = await provider.headObject(key)

    assert(head !== null, 'HEAD 应返回对象')
    assert(head.sizeBytes === SAMPLE.length, 'HEAD 大小与上传不一致')
    console.log(`2. HeadObject 成功 size=${head.sizeBytes}`)

    const full = await provider.getObject({ key })
    const downloaded = await collect(full.stream)

    assert(sha256(downloaded) === expectedSha, 'GET 下载内容的 SHA-256 不匹配')
    assert(!full.partial, '无 Range 时 partial 应为 false')
    console.log(`3. GetObject 下载并校验 SHA-256 一致 totalSize=${full.totalSize}`)

    const ranged = await provider.getObject({ key, range: { start: RANGE_START, end: RANGE_END } })
    const rangedBody = await collect(ranged.stream)
    const expectedSlice = SAMPLE.subarray(RANGE_START, RANGE_END + 1)

    assert(ranged.partial, 'Range 请求 partial 应为 true')
    assert(
      rangedBody.equals(expectedSlice),
      'Range 返回内容与预期切片不一致（服务端可能忽略 Range）',
    )
    assert(
      ranged.contentRange === `bytes ${RANGE_START}-${RANGE_END}/${SAMPLE.length}`,
      `Content-Range 形态不符合契约：${ranged.contentRange ?? '(空)'}`,
    )
    console.log(`4. Range 校验通过 contentRange=${ranged.contentRange}`)

    // 直接观察七牛原始响应，记录真实的 Range / Content-Range 行为
    const raw = await client.send(
      new GetObjectCommand({
        Bucket: provider.bucketName,
        Key: key,
        Range: `bytes=${RANGE_START}-${RANGE_END}`,
      }),
    )

    console.log(
      `5. 原始 S3 响应 status=${raw.$metadata.httpStatusCode} ` +
        `contentRange=${raw.ContentRange ?? '(空)'} contentLength=${raw.ContentLength ?? '(空)'} ` +
        `etag=${raw.ETag ?? '(空)'}`,
    )

    if (raw.$metadata.httpStatusCode !== 206 || raw.ContentRange === undefined) {
      console.log('   注意：七牛未按 206/Content-Range 响应，Provider 已启用内部切片降级')
    }

    await provider.deleteObject(key)
    console.log('6. DeleteObject 成功')

    const afterDelete = await provider.headObject(key)

    assert(afterDelete === null, '删除后 HEAD 应返回 null')
    console.log('7. HEAD 确认对象已不存在')

    await provider.deleteObject(key)
    console.log('8. DeleteObject 幂等性校验通过（第二次删除不报错）')

    console.log('联调完成：全部校验通过')
  } finally {
    // 只清理本次创建的 key，且失败不影响退出码判断
    await provider.deleteObject(key).catch(() => {})
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
