import { StorageInvalidRangeError } from './storage.errors.js'

export interface NormalizedRange {
  start: number
  end: number
}

/**
 * 校验并规范化对象形式的 Range。
 *
 * 规则：
 * - end 省略 → 读到文件末尾；
 * - end >= totalSize → 截断为 totalSize - 1，不报错；
 * - start >= totalSize、start > end、空文件 → 416 语义错误。
 */
export function normalizeRange(
  range: { start: number; end?: number } | undefined,
  totalSize: number,
): NormalizedRange | undefined {
  if (range === undefined) return undefined

  if (totalSize === 0) throw new StorageInvalidRangeError(totalSize)

  const { start, end: requestedEnd } = range

  if (!Number.isSafeInteger(start) || start < 0) {
    throw new StorageInvalidRangeError(totalSize)
  }

  if (start >= totalSize) {
    throw new StorageInvalidRangeError(totalSize)
  }

  if (requestedEnd !== undefined) {
    if (!Number.isSafeInteger(requestedEnd) || requestedEnd < 0) {
      throw new StorageInvalidRangeError(totalSize)
    }

    if (start > requestedEnd) {
      throw new StorageInvalidRangeError(totalSize)
    }
  }

  const end = requestedEnd === undefined ? totalSize - 1 : Math.min(requestedEnd, totalSize - 1)

  return { start, end }
}

/**
 * 解析 HTTP Range 头。
 *
 * 第一版只支持单段 `bytes=start-end` / `bytes=start-`；
 * 多段、后缀区间与其它语法一律抛 416 语义错误。
 */
export function parseHttpRangeHeader(
  header: string | undefined,
  totalSize: number,
): NormalizedRange | undefined {
  if (header === undefined) return undefined

  const value = header.trim()

  if (!value.toLowerCase().startsWith('bytes=')) {
    throw new StorageInvalidRangeError(totalSize)
  }

  const spec = value.slice('bytes='.length).trim()

  if (spec.includes(',')) {
    throw new StorageInvalidRangeError(totalSize)
  }

  const match = /^(\d+)-(\d*)$/.exec(spec)

  if (match === null) {
    throw new StorageInvalidRangeError(totalSize)
  }

  const start = Number(match[1])
  const end = match[2] === '' ? undefined : Number(match[2])

  return normalizeRange({ start, end }, totalSize)
}

export function buildContentRange(start: number, end: number, totalSize: number): string {
  return `bytes ${start}-${end}/${totalSize}`
}
