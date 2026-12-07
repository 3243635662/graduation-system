/**
 * 「当前有效」关系的统一过滤条件
 *
 * 班主任任职、辅导员分配、协管资格特殊授权共用同一套有效性语义：
 * 1. 未撤销（revokedAt 为空）；
 * 2. 已生效（validFrom <= now）；
 * 3. 未过期（validUntil 为空或 > now）。
 *
 * 该条件被写入、列表查询与组织停用前的警告统计共同使用，
 * 避免「停用警告」和「任职列表」对有效性的判断出现分歧。
 *
 * 注意：UserRole 没有 revokedAt（撤销即删除行），不要套用本条件。
 */
export interface EffectiveRelationWindow {
  revokedAt: null
  validFrom: { lte: Date }
  OR: Array<{ validUntil: null } | { validUntil: { gt: Date } }>
}

export function effectiveRelationWhere(now: Date = new Date()): EffectiveRelationWindow {
  return {
    revokedAt: null,
    validFrom: { lte: now },
    OR: [{ validUntil: null }, { validUntil: { gt: now } }],
  }
}
