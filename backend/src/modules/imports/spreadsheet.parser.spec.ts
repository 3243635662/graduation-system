import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'

import { DEFAULT_ROSTER_IMPORT_LIMITS, ROSTER_IMPORT_ERROR } from './import.constants.js'
import { buildRosterTemplateCsv, buildRosterTemplateXlsx } from './roster-template.js'
import { parseCsvMatrix, parseRosterSpreadsheet } from './spreadsheet.parser.js'

const limits = DEFAULT_ROSTER_IMPORT_LIMITS

async function xlsxBuffer(
  build: (sheet: ExcelJS.Worksheet) => void,
  sheetCount = 1,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()

  for (let index = 0; index < sheetCount; index += 1) {
    const sheet = workbook.addWorksheet(index === 0 ? '学生名单' : `Sheet${index + 1}`)
    build(sheet)
  }

  const buffer = await workbook.xlsx.writeBuffer()

  return Buffer.from(buffer as ArrayBuffer)
}

describe('parseCsvMatrix', () => {
  it('支持引号、逗号与转义引号', () => {
    expect(parseCsvMatrix('a,b\r\n"x,1","he said ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x,1', 'he said "hi"'],
    ])
  })
})

describe('parseRosterSpreadsheet（CSV）', () => {
  it('保留前导零、解析中文并返回物理行号', async () => {
    const csv = Buffer.from('学号,姓名,学院编码\r\n00123,张三,CS\r\n', 'utf8')
    const parsed = await parseRosterSpreadsheet(csv, 'csv', limits)

    expect(parsed.issues).toEqual([])
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]?.rowNumber).toBe(2)
    expect(parsed.rows[0]?.normalized.studentNo).toBe('00123')
    expect(parsed.rows[0]?.normalized.realName).toBe('张三')
    expect(parsed.rows[0]?.normalized.departmentCode).toBe('CS')
  })

  it('正确处理 UTF-8 BOM', async () => {
    const csv = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('学号\n001\n', 'utf8')])
    const parsed = await parseRosterSpreadsheet(csv, 'csv', limits)

    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0]?.normalized.studentNo).toBe('001')
  })

  it('非 UTF-8 编码给出明确错误', async () => {
    const gbkLike = Buffer.from([0xd5, 0xc5, 0xc8, 0xfd, 0x0a])
    const parsed = await parseRosterSpreadsheet(gbkLike, 'csv', limits)

    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.ENCODING_INVALID)
    expect(parsed.rows).toEqual([])
  })

  it('跳过空行但保留后续行的物理行号', async () => {
    const csv = Buffer.from('学号\n001\n\n\n002\n', 'utf8')
    const parsed = await parseRosterSpreadsheet(csv, 'csv', limits)

    expect(parsed.rows.map((row) => row.rowNumber)).toEqual([2, 5])
  })

  it('缺少必填表头判为整表错误', async () => {
    const parsed = await parseRosterSpreadsheet(Buffer.from('姓名\n张三\n', 'utf8'), 'csv', limits)

    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.HEADER_MISMATCH)
  })

  it('未知表头判为整表错误', async () => {
    const parsed = await parseRosterSpreadsheet(
      Buffer.from('学号,身份证号\n001,x\n', 'utf8'),
      'csv',
      limits,
    )

    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.HEADER_MISMATCH)
  })

  it('列数超限判为整表错误', async () => {
    const header = ['学号', ...Array.from({ length: 20 }, (_, index) => `列${index}`)]
    const parsed = await parseRosterSpreadsheet(
      Buffer.from(`${header.join(',')}\n001\n`, 'utf8'),
      'csv',
      limits,
    )

    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.COLUMN_LIMIT_EXCEEDED)
  })

  it('数据行数超限时给出错误并停止解析', async () => {
    const rows = Array.from({ length: 6 }, (_, index) => `00${index}`)
    const csv = Buffer.from(`学号\n${rows.join('\n')}\n`, 'utf8')
    const parsed = await parseRosterSpreadsheet(csv, 'csv', { ...limits, maxRows: 3 })

    expect(parsed.rows).toHaveLength(3)
    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.ROW_LIMIT_EXCEEDED)
  })
})

describe('parseRosterSpreadsheet（xlsx）', () => {
  it('读取第一个工作表并保留物理行号', async () => {
    const buffer = await xlsxBuffer((sheet) => {
      sheet.addRow(['学号', '姓名'])
      sheet.addRow(['00123', '张三'])
      sheet.addRow([])
      sheet.addRow(['00456', '李四'])
    })

    const parsed = await parseRosterSpreadsheet(buffer, 'xlsx', limits)

    expect(parsed.sheetNames).toEqual(['学生名单'])
    expect(parsed.rows.map((row) => row.rowNumber)).toEqual([2, 4])
    expect(parsed.rows[0]?.normalized.studentNo).toBe('00123')
    expect(parsed.rows[0]?.sheetName).toBe('学生名单')
  })

  it('公式单元格被拒绝，不执行公式', async () => {
    const buffer = await xlsxBuffer((sheet) => {
      sheet.addRow(['学号', '姓名'])
      sheet.addRow([{ formula: 'A1&"1"', result: '001' }, '张三'])
    })

    const parsed = await parseRosterSpreadsheet(buffer, 'xlsx', limits)

    expect(parsed.rows[0]?.parseError?.code).toBe(ROSTER_IMPORT_ERROR.FORMULA_NOT_ALLOWED)
  })

  it('数值格式学号被判为非法（会丢失前导零）', async () => {
    const buffer = await xlsxBuffer((sheet) => {
      sheet.addRow(['学号'])
      sheet.addRow([123])
    })

    const parsed = await parseRosterSpreadsheet(buffer, 'xlsx', limits)

    expect(parsed.rows[0]?.parseError?.code).toBe(ROSTER_IMPORT_ERROR.STUDENT_NO_NOT_TEXT)
  })

  it('工作表数量超限判为整表错误', async () => {
    const buffer = await xlsxBuffer((sheet) => {
      sheet.addRow(['学号'])
      sheet.addRow(['001'])
    }, 5)

    const parsed = await parseRosterSpreadsheet(buffer, 'xlsx', limits)

    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.SHEET_COUNT_EXCEEDED)
  })

  it('不支持的扩展名给出明确错误', async () => {
    const parsed = await parseRosterSpreadsheet(Buffer.from('x'), 'xlsm', limits)

    expect(parsed.issues[0]?.code).toBe(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID)
  })
})

describe('模板生成', () => {
  it('xlsx 模板包含表头与说明表，可被自身解析', async () => {
    const buffer = await buildRosterTemplateXlsx()
    const parsed = await parseRosterSpreadsheet(buffer, 'xlsx', limits)

    expect(parsed.issues).toEqual([])
    expect(parsed.rows).toEqual([])
    expect(parsed.sheetNames).toContain('学生名单')
  })

  it('csv 模板带 BOM 且只有表头', async () => {
    const buffer = buildRosterTemplateCsv()

    expect(buffer[0]).toBe(0xef)
    expect(buffer.subarray(0, 3).toString('hex')).toBe('efbbbf')

    const parsed = await parseRosterSpreadsheet(buffer, 'csv', limits)

    expect(parsed.issues).toEqual([])
    expect(parsed.rows).toEqual([])
  })
})
