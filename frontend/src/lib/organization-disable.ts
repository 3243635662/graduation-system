import type { OrganizationDisableWarning } from '@/services/types/rbac.type'

/**
 * 停用成功后的警告文案
 *
 * 停用组织不会撤销任何班主任任职 / 辅导员分配 / 协管授权，
 * 因此必须明确告知还剩多少条有效关系，避免管理员误以为已经被清理。
 */
export function formatDisableWarnings(warnings: OrganizationDisableWarning[]): string[] {
  return warnings.map(
    (warning) => `${warning.label} ${warning.count} 条仍保留，停用不会自动撤销，恢复组织后继续生效`,
  )
}

/**
 * 停用被拒绝的原因文案
 *
 * 后端 409 的 message 已经包含具体数量，这里只做兜底，
 * 避免直接把原始错误对象展示给用户。
 */
export function formatDisableBlockedReason(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message

  return '停用失败：请先处理下级组织或在读学生后再试'
}
