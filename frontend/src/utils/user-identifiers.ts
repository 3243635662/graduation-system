import type { AuthUser } from '@graduation/shared'

/** 身份号码类型；教师号与工号相同时合并为一个条目 */
export type UserIdentifierKind =
  | 'studentNo'
  | 'teacherNo'
  | 'employeeNo'
  | 'teacherEmployeeNo'
  | 'userId'

export interface UserIdentifier {
  kind: UserIdentifierKind
  label: string
  /** 实际复制的完整值（已 trim） */
  value: string
  /** 页面展示值；账号标识会截断，号码不截断 */
  displayValue: string
}

const MAX_CODE_LENGTH = 32

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)

    if (code <= 0x1f || code === 0x7f) return true
  }

  return false
}

/**
 * 号码规范化：只接受非空、无控制字符且不超过数据库字段长度的字符串。
 * 异常值直接剔除，避免把脏数据展示成可复制号码。
 */
function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null

  const normalized = value.trim()

  if (!normalized || normalized.length > MAX_CODE_LENGTH || hasControlChars(normalized)) {
    return null
  }

  return normalized
}

function shortenUserId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}...` : id
}

/**
 * 按固定顺序解析身份标识：学号 → 教师号 → 工号 → 账号标识兜底。
 *
 * - 教师号与工号并存且不同时两者都返回，各自可复制；
 * - 教师号与工号相同时合并为「教师号 / 工号」，只复制一次；
 * - 所有号码都缺失或格式异常时，才退回账号标识（UUID 截断展示、完整值可复制）。
 */
export function resolveUserIdentifiers(user: AuthUser | null): UserIdentifier[] {
  if (!user) return []

  const identifiers: UserIdentifier[] = []
  const studentNo = normalizeCode(user.studentNo)
  const teacherNo = normalizeCode(user.teacherNo)
  const employeeNo = normalizeCode(user.employeeNo)

  if (studentNo) {
    identifiers.push({
      kind: 'studentNo',
      label: '学号',
      value: studentNo,
      displayValue: studentNo,
    })
  }

  if (teacherNo) {
    identifiers.push({
      kind: 'teacherNo',
      label: '教师号',
      value: teacherNo,
      displayValue: teacherNo,
    })
  }

  if (employeeNo) {
    if (teacherNo === employeeNo) {
      const mergedIndex = identifiers.findIndex((item) => item.kind === 'teacherNo')

      if (mergedIndex >= 0) {
        identifiers[mergedIndex] = {
          ...identifiers[mergedIndex],
          kind: 'teacherEmployeeNo',
          label: '教师号 / 工号',
        }
      } else {
        identifiers.push({
          kind: 'teacherEmployeeNo',
          label: '教师号 / 工号',
          value: employeeNo,
          displayValue: employeeNo,
        })
      }
    } else {
      identifiers.push({
        kind: 'employeeNo',
        label: '工号',
        value: employeeNo,
        displayValue: employeeNo,
      })
    }
  }

  if (identifiers.length === 0) {
    const id = typeof user.id === 'string' ? user.id.trim() : ''

    if (id && !hasControlChars(id)) {
      identifiers.push({
        kind: 'userId',
        label: '账号标识',
        value: id,
        displayValue: shortenUserId(id),
      })
    }
  }

  return identifiers
}
