import { ROSTER_IMPORT_ERROR } from './import.constants.js'
import type { ParsedRosterRow } from './spreadsheet.parser.js'

/** 校验所需的最小学生快照 */
export interface StudentCandidate {
  profileId: string
  studentNo: string
  realName: string
  /** 账号状态；非 ACTIVE 或已软删除视为不可导入 */
  accountUsable: boolean
  classId: string | null
  classCode: string | null
  majorCode: string | null
  departmentCode: string | null
}

export interface RosterValidationContext {
  /** 学号 → 学生快照（只包含已注册且有档案的学生） */
  candidates: Map<string, StudentCandidate>
  /** 已在当前批次中的 studentProfileId */
  inBatchProfileIds: Set<string>
  /** 已属于其它仍有效批次：studentProfileId → 批次编码 */
  otherEffectiveBatchByProfileId: Map<string, string>
  /** 允许的班级 ID 集合；null 表示不限制（全校范围） */
  allowedClassIds: Set<string> | null
}

export interface RosterRowVerdict {
  status: 'VALID' | 'EXISTING' | 'INVALID'
  errorCode: string | null
  errorMessage: string | null
  studentProfileId: string | null
}

const STUDENT_NO_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

function invalid(code: string, message: string): RosterRowVerdict {
  return { status: 'INVALID', errorCode: code, errorMessage: message, studentProfileId: null }
}

/**
 * 单行业务校验。
 *
 * 顺序：解析期错误 → 必填/格式 → 文件内重复 → 学号匹配 → 账号可用 →
 * 姓名核对 → 组织核对 → 数据范围 → 批次内已存在 → 其它有效批次冲突。
 *
 * 不修改任何学生档案：导入只负责建立批次参与关系。
 */
export function validateRosterRow(
  row: ParsedRosterRow,
  context: RosterValidationContext,
  seenStudentNos: Set<string>,
): RosterRowVerdict {
  if (row.parseError !== null) {
    return invalid(row.parseError.code, row.parseError.message)
  }

  const studentNo = row.normalized.studentNo

  if (studentNo === '') {
    return invalid(ROSTER_IMPORT_ERROR.FIELD_REQUIRED, `第 ${row.rowNumber} 行缺少学号`)
  }

  if (!STUDENT_NO_PATTERN.test(studentNo)) {
    return invalid(
      ROSTER_IMPORT_ERROR.STUDENT_NO_INVALID,
      `第 ${row.rowNumber} 行学号格式非法（只允许字母、数字、下划线与中划线，最长 32 位）`,
    )
  }

  if (seenStudentNos.has(studentNo)) {
    return invalid(
      ROSTER_IMPORT_ERROR.DUPLICATE_IN_FILE,
      `第 ${row.rowNumber} 行学号 ${studentNo} 在文件中重复出现`,
    )
  }

  seenStudentNos.add(studentNo)

  const candidate = context.candidates.get(studentNo)

  if (candidate === undefined) {
    return invalid(
      ROSTER_IMPORT_ERROR.STUDENT_NOT_FOUND,
      `学号 ${studentNo} 未匹配到学生花名册档案，导入不会创建档案或账号`,
    )
  }

  if (!candidate.accountUsable) {
    return invalid(
      ROSTER_IMPORT_ERROR.STUDENT_ACCOUNT_INACTIVE,
      `学号 ${studentNo} 对应账号不可用（未激活或已停用）`,
    )
  }

  const expectedName = row.normalized.realName

  if (expectedName !== null && expectedName !== candidate.realName) {
    return invalid(ROSTER_IMPORT_ERROR.NAME_MISMATCH, `学号 ${studentNo} 的姓名与系统记录不一致`)
  }

  const orgMismatch = findOrgMismatch(row, candidate)

  if (orgMismatch !== null) {
    return invalid(ROSTER_IMPORT_ERROR.ORG_MISMATCH, orgMismatch)
  }

  if (
    context.allowedClassIds !== null &&
    (candidate.classId === null || !context.allowedClassIds.has(candidate.classId))
  ) {
    return invalid(
      ROSTER_IMPORT_ERROR.OUT_OF_SCOPE,
      `学号 ${studentNo} 不在当前账号的授权组织范围内`,
    )
  }

  if (context.inBatchProfileIds.has(candidate.profileId)) {
    return {
      status: 'EXISTING',
      errorCode: null,
      errorMessage: '该学生已在当前批次名单中，导入时跳过',
      studentProfileId: candidate.profileId,
    }
  }

  const otherBatch = context.otherEffectiveBatchByProfileId.get(candidate.profileId)

  if (otherBatch !== undefined) {
    return invalid(
      ROSTER_IMPORT_ERROR.BATCH_CONFLICT,
      `学号 ${studentNo} 已属于其它仍有效的毕业批次（${otherBatch}）`,
    )
  }

  return {
    status: 'VALID',
    errorCode: null,
    errorMessage: null,
    studentProfileId: candidate.profileId,
  }
}

/** 组织编码核对：只比较，不修改学生归属 */
function findOrgMismatch(row: ParsedRosterRow, candidate: StudentCandidate): string | null {
  const { classCode, majorCode, departmentCode } = row.normalized
  const provided = [classCode, majorCode, departmentCode].some((value) => value !== null)

  if (!provided) return null

  if (candidate.classId === null) {
    return `学号 ${candidate.studentNo} 尚未分班，无法核对学院/专业/班级编码`
  }

  if (classCode !== null && classCode !== candidate.classCode) {
    return `学号 ${candidate.studentNo} 的班级编码与系统记录不一致`
  }

  if (majorCode !== null && majorCode !== candidate.majorCode) {
    return `学号 ${candidate.studentNo} 的专业编码与系统记录不一致`
  }

  if (departmentCode !== null && departmentCode !== candidate.departmentCode) {
    return `学号 ${candidate.studentNo} 的学院编码与系统记录不一致`
  }

  return null
}
