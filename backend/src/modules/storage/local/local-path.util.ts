import path from 'node:path'

import { StorageInvalidKeyError } from '../storage.errors.js'

const MAX_OBJECT_KEY_LENGTH = 512

/** 每段只允许小写字母/数字开头，后续允许小写字母、数字、点、下划线、连字符 */
const KEY_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]*$/

/**
 * 校验后端生成的 objectKey。
 *
 * 拒绝：空值、超长、反斜杠、NUL、绝对路径、盘符 / UNC、`.` / `..` 段、
 * 空段（连续斜杠）以及任何大写或未列入白名单的字符。
 */
export function assertSafeObjectKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_OBJECT_KEY_LENGTH) {
    throw new StorageInvalidKeyError('objectKey 长度非法')
  }

  if (key.includes('\\') || key.includes('\0') || key.startsWith('/') || key.includes(':')) {
    throw new StorageInvalidKeyError('objectKey 含非法字符')
  }

  const segments = key.split('/')

  if (segments.length === 0) {
    throw new StorageInvalidKeyError('objectKey 不能为空')
  }

  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new StorageInvalidKeyError('objectKey 含非法路径段')
    }

    if (!KEY_SEGMENT_PATTERN.test(segment)) {
      throw new StorageInvalidKeyError(`objectKey 路径段非法：${segment}`)
    }
  }
}

/**
 * 把 objectKey 解析为根目录内的绝对路径。
 *
 * path.resolve 只是第一层粗筛；调用方还必须做符号链接与 realpath 校验。
 */
export function resolveSafePath(root: string, key: string): string {
  assertSafeObjectKey(key)

  const absolute = path.resolve(root, key)
  const rootWithSeparator = root.endsWith(path.sep) ? root : `${root}${path.sep}`

  if (absolute === root || !absolute.startsWith(rootWithSeparator)) {
    throw new StorageInvalidKeyError('objectKey 越出存储根目录')
  }

  return absolute
}
