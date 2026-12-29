import { NotFoundException } from '@nestjs/common'

import type { Prisma } from '../../../generated/prisma/client.js'

/**
 * 任职时间区间并发防护
 *
 * 统一使用半开区间 [validFrom, effectiveEnd)，其中
 * effectiveEnd = min(validUntil, revokedAt)，两者都为空表示无限远。
 *
 * 同一班级的所有任职写操作都必须先对 organization_units 行加排他锁，
 * 在锁内重新读取并检查重叠，避免 findFirst → create 的竞态。
 */

export function effectiveEnd(validUntil: Date | null, revokedAt: Date | null): number {
  const ends = [validUntil?.getTime(), revokedAt?.getTime()].filter(
    (value): value is number => typeof value === 'number',
  )

  return ends.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...ends)
}

export function intervalsOverlap(aStart: Date, aEnd: number, bStart: Date, bEnd: number): boolean {
  return aStart.getTime() < bEnd && bStart.getTime() < aEnd
}

/** 判断新任职区间是否与已有记录重叠 */
export function hasOverlap(
  candidate: { validFrom: Date; validUntil: Date | null },
  existing: Array<{ validFrom: Date; validUntil: Date | null; revokedAt: Date | null }>,
): boolean {
  const candidateEnd = effectiveEnd(candidate.validUntil, null)

  return existing.some((row) =>
    intervalsOverlap(
      candidate.validFrom,
      candidateEnd,
      row.validFrom,
      effectiveEnd(row.validUntil, row.revokedAt),
    ),
  )
}

/**
 * 按固定 ID 顺序锁定班级行，避免多班级操作互相死锁。
 *
 * 必须在 Prisma interactive transaction 内调用；
 * 锁持有到事务提交或回滚。
 */
export async function lockClassRows(
  tx: Prisma.TransactionClient,
  classIds: string[],
): Promise<void> {
  const ordered = [...new Set(classIds)].sort()

  for (const classId of ordered) {
    await tx.$queryRaw`SELECT id FROM organization_units WHERE id = ${classId} FOR UPDATE`
  }
}

/**
 * 教师指导人数并发防护
 *
 * 所有会改变教师当前指导人数的写操作（建立、撤销、改派、导入），
 * 都必须在同一业务事务中、在指导人数统计（当前读）之前调用本方法，
 * 以保证「加锁 → 统计人数 → 写入」串行化，避免两个事务同时读到旧人数而突破上限。
 *
 * 改派涉及原教师与目标教师时必须一次性传入两个 ID：
 * 去重后按 ID 升序逐行加排他锁，固定顺序可避免双向改派互相死锁。
 * 禁止使用进程内 Mutex 替代数据库行锁（多实例部署下无效）。
 */
export async function lockTeacherProfileRows(
  tx: Prisma.TransactionClient,
  teacherProfileIds: string[],
): Promise<void> {
  const ordered = [...new Set(teacherProfileIds)].toSorted()

  for (const teacherProfileId of ordered) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM teacher_profiles WHERE id = ${teacherProfileId} FOR UPDATE
    `

    if (rows.length !== 1) {
      throw new NotFoundException('指导教师不存在')
    }
  }
}
