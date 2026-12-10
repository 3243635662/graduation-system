import { describe, expect, it } from 'vitest'

import { ROSTER_IMPORT_ERROR } from './import.constants.js'
import {
  validateRosterRow,
  type RosterValidationContext,
  type StudentCandidate,
} from './roster-validation.js'
import type { ParsedRosterRow } from './spreadsheet.parser.js'

function candidate(overrides: Partial<StudentCandidate> = {}): StudentCandidate {
  return {
    profileId: 'profile-1',
    studentNo: '00123',
    realName: '张三',
    accountUsable: true,
    classId: 'class-1',
    classCode: 'CS-2023-01',
    majorCode: 'CS-MAJOR',
    departmentCode: 'CS-DEPT',
    ...overrides,
  }
}

function row(overrides: Partial<ParsedRosterRow> = {}): ParsedRosterRow {
  return {
    rowNumber: 2,
    sheetName: '学生名单',
    raw: {},
    normalized: {
      studentNo: '00123',
      realName: '张三',
      departmentCode: null,
      majorCode: null,
      classCode: null,
    },
    parseError: null,
    ...overrides,
  }
}

function context(overrides: Partial<RosterValidationContext> = {}): RosterValidationContext {
  return {
    candidates: new Map([['00123', candidate()]]),
    inBatchProfileIds: new Set<string>(),
    otherEffectiveBatchByProfileId: new Map<string, string>(),
    allowedClassIds: null,
    ...overrides,
  }
}

describe('validateRosterRow', () => {
  it('学号匹配成功且无冲突时为 VALID', () => {
    const verdict = validateRosterRow(row(), context(), new Set())

    expect(verdict).toEqual({
      status: 'VALID',
      errorCode: null,
      errorMessage: null,
      studentProfileId: 'profile-1',
    })
  })

  it('解析期错误直接判为无效', () => {
    const verdict = validateRosterRow(
      row({ parseError: { code: ROSTER_IMPORT_ERROR.FORMULA_NOT_ALLOWED, message: '公式' } }),
      context(),
      new Set(),
    )

    expect(verdict.status).toBe('INVALID')
    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.FORMULA_NOT_ALLOWED)
  })

  it('缺少学号判为必填错误', () => {
    const verdict = validateRosterRow(
      row({ normalized: { ...row().normalized, studentNo: '' } }),
      context(),
      new Set(),
    )

    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.FIELD_REQUIRED)
  })

  it('学号格式非法', () => {
    const verdict = validateRosterRow(
      row({ normalized: { ...row().normalized, studentNo: '00 123' } }),
      context(),
      new Set(),
    )

    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.STUDENT_NO_INVALID)
  })

  it('文件内重复学号只有第一次有效', () => {
    const seen = new Set<string>()
    const first = validateRosterRow(row(), context(), seen)
    const second = validateRosterRow(row({ rowNumber: 3 }), context(), seen)

    expect(first.status).toBe('VALID')
    expect(second.errorCode).toBe(ROSTER_IMPORT_ERROR.DUPLICATE_IN_FILE)
  })

  it('未注册学生进入错误记录，不创建账号', () => {
    const verdict = validateRosterRow(row(), context({ candidates: new Map() }), new Set())

    expect(verdict.status).toBe('INVALID')
    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.STUDENT_NOT_FOUND)
  })

  it('账号不可用时拒绝导入', () => {
    const verdict = validateRosterRow(
      row(),
      context({ candidates: new Map([['00123', candidate({ accountUsable: false })]]) }),
      new Set(),
    )

    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.STUDENT_ACCOUNT_INACTIVE)
  })

  it('姓名不一致时拒绝导入', () => {
    const verdict = validateRosterRow(
      row({ normalized: { ...row().normalized, realName: '李四' } }),
      context(),
      new Set(),
    )

    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.NAME_MISMATCH)
  })

  it('姓名留空时不做姓名核对', () => {
    const verdict = validateRosterRow(
      row({ normalized: { ...row().normalized, realName: null } }),
      context(),
      new Set(),
    )

    expect(verdict.status).toBe('VALID')
  })

  it('学院/专业/班级编码与系统记录不一致时拒绝导入', () => {
    for (const key of ['departmentCode', 'majorCode', 'classCode'] as const) {
      const verdict = validateRosterRow(
        row({ normalized: { ...row().normalized, [key]: 'WRONG' } }),
        context(),
        new Set(),
      )

      expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.ORG_MISMATCH)
    }
  })

  it('组织编码一致时通过', () => {
    const verdict = validateRosterRow(
      row({
        normalized: {
          studentNo: '00123',
          realName: '张三',
          departmentCode: 'CS-DEPT',
          majorCode: 'CS-MAJOR',
          classCode: 'CS-2023-01',
        },
      }),
      context(),
      new Set(),
    )

    expect(verdict.status).toBe('VALID')
  })

  it('未分班学生填写组织编码时判为组织不匹配', () => {
    const verdict = validateRosterRow(
      row({ normalized: { ...row().normalized, classCode: 'CS-2023-01' } }),
      context({ candidates: new Map([['00123', candidate({ classId: null, classCode: null })]]) }),
      new Set(),
    )

    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.ORG_MISMATCH)
  })

  it('超出授权组织范围时拒绝导入', () => {
    const verdict = validateRosterRow(
      row(),
      context({ allowedClassIds: new Set(['class-other']) }),
      new Set(),
    )

    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.OUT_OF_SCOPE)
  })

  it('已在当前批次中的学生标记为已存在并跳过', () => {
    const verdict = validateRosterRow(
      row(),
      context({ inBatchProfileIds: new Set(['profile-1']) }),
      new Set(),
    )

    expect(verdict.status).toBe('EXISTING')
    expect(verdict.studentProfileId).toBe('profile-1')
  })

  it('已属于其它仍有效批次时判为冲突', () => {
    const verdict = validateRosterRow(
      row(),
      context({ otherEffectiveBatchByProfileId: new Map([['profile-1', '2025-BATCH']]) }),
      new Set(),
    )

    expect(verdict.status).toBe('INVALID')
    expect(verdict.errorCode).toBe(ROSTER_IMPORT_ERROR.BATCH_CONFLICT)
    expect(verdict.errorMessage).toContain('2025-BATCH')
  })
})
