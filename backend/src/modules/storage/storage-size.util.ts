/**
 * Prisma BigInt / number → API 输出字符串。
 *
 * BigInt 不能直接交给 JSON.stringify，所有对外 DTO 必须经过此函数；
 * 反向（字符串 → BigInt）由 Prisma 在写入时完成。
 */
export function toSizeBytesString(value: bigint | number | string): string {
  if (typeof value === 'string') {
    if (!/^\d+$/.test(value)) {
      throw new TypeError(`sizeBytes 非法：${value}`)
    }
    return value
  }

  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new RangeError('sizeBytes 不能为负数')
    }
    return value.toString()
  }

  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`sizeBytes 非法：${value}`)
  }

  return String(value)
}
