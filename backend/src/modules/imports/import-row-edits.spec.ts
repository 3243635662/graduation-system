import { describe, expect, it } from 'vitest'

import { applyImportRowEdits, PARSE_LEVEL_ERROR_CODES } from './import-row-edits.js'

describe('applyImportRowEdits', () => {
  it('只回写允许的字段，并同步 raw/normalized', () => {
    const rows = [
      {
        rowNumber: 2,
        rawData: { 学号: 'S001', 姓名: '张三' },
        normalizedData: { studentNo: 'S001', realName: '张三' },
      },
    ]

    const result = applyImportRowEdits(
      rows,
      [{ rowNumber: 2, values: { studentNo: 'S002', status: 'VALID' } }],
      {
        allowedKeys: ['studentNo', 'realName'],
        headerByKey: { studentNo: '学号', realName: '姓名' },
      },
    )

    expect(result).toHaveLength(1)
    expect(result[0]?.normalized).toMatchObject({ studentNo: 'S002', realName: '张三' })
    expect(result[0]?.raw).toMatchObject({ 学号: 'S002', 姓名: '张三' })
    expect(result[0]?.normalized).not.toHaveProperty('status')
  })

  it('可编辑字段的空字符串按 nullableKeys 转为 null', () => {
    const rows = [
      { rowNumber: 3, rawData: { 班级编码: 'CS-1' }, normalizedData: { classCode: 'CS-1' } },
    ]

    const result = applyImportRowEdits(rows, [{ rowNumber: 3, values: { classCode: '' } }], {
      allowedKeys: ['classCode'],
      headerByKey: { classCode: '班级编码' },
      nullableKeys: ['classCode'],
    })

    expect(result[0]?.normalized.classCode).toBeNull()
  })

  it('解析期错误码集合包含文件级错误', () => {
    expect(PARSE_LEVEL_ERROR_CODES.has('FILE_FORMAT_INVALID')).toBe(true)
    expect(PARSE_LEVEL_ERROR_CODES.has('DUPLICATE_IN_FILE')).toBe(false)
  })
})
