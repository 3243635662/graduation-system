import ExcelJS from 'exceljs'

const ERROR_SHEET_NAME = '导入错误'
const ROW_NUMBER_HEADER = '物理行号'
const ERROR_CODE_HEADER = '错误码'
const ERROR_MESSAGE_HEADER = '错误原因'

const ROW_NUMBER_WIDTH = 12
const ERROR_CODE_WIDTH = 28
const ERROR_MESSAGE_WIDTH = 60
const MIN_COLUMN_WIDTH = 12
const MAX_COLUMN_WIDTH = 36

interface ImportErrorReportJob {
  type: string
  fileName: string
}

interface ImportErrorReportRow {
  rowNumber: number
  data: Record<string, unknown>
  errorCode: string | null
  errorMessage: string | null
}

interface ImportErrorReportColumn {
  key: string
  header: string
}

interface BuildImportErrorReportXlsxInput {
  job: ImportErrorReportJob
  rows: ImportErrorReportRow[]
  columns: ImportErrorReportColumn[]
}

type SupportedCellValue = string | number | boolean | Date

function toCellValue(value: unknown): SupportedCellValue {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) {
    return value
  }
  if (typeof value === 'bigint') return value.toString()

  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return JSON.stringify(value)
  }
}

function widthForHeader(header: string): number {
  const displayLength = Array.from(header).reduce(
    (total, char) => total + (char.charCodeAt(0) > 255 ? 2 : 1),
    0,
  )

  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, displayLength + 4))
}

/** 生成标注版导入错误报告：每行保留物理行号、原始列值与错误说明 */
export async function buildImportErrorReportXlsx(
  input: BuildImportErrorReportXlsxInput,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()

  workbook.creator = 'graduation-system'
  workbook.title = `${input.job.type} 导入错误报告`
  workbook.subject = input.job.fileName

  const sheet = workbook.addWorksheet(ERROR_SHEET_NAME)
  const headers = [
    ROW_NUMBER_HEADER,
    ...input.columns.map((column) => column.header),
    ERROR_CODE_HEADER,
    ERROR_MESSAGE_HEADER,
  ]

  sheet.addRow(headers)
  sheet.getRow(1).font = { bold: true }
  sheet.views = [{ state: 'frozen', ySplit: 1 }]

  sheet.getColumn(1).width = ROW_NUMBER_WIDTH
  input.columns.forEach((column, index) => {
    sheet.getColumn(index + 2).width = widthForHeader(column.header)
  })
  sheet.getColumn(input.columns.length + 2).width = ERROR_CODE_WIDTH
  sheet.getColumn(input.columns.length + 3).width = ERROR_MESSAGE_WIDTH

  for (const row of input.rows) {
    const values: SupportedCellValue[] = [
      row.rowNumber,
      ...input.columns.map((column) => toCellValue(row.data[column.key])),
      row.errorCode ?? '',
      row.errorMessage ?? '',
    ]

    const excelRow = sheet.addRow(values)

    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      // 字符串列显式按文本写入，保留学号等前导零
      if (colNumber > 1 && typeof cell.value === 'string') cell.numFmt = '@'
    })
  }

  const buffer = await workbook.xlsx.writeBuffer()

  return Buffer.from(buffer as ArrayBuffer)
}
