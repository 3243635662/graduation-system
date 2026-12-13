import ExcelJS from 'exceljs'

import type { ImportColumnDefinition } from './generic-parser.js'

/** 生成通用导入模板：数据表 + 说明页，工号/学号列强制文本格式 */
export async function buildGenericTemplateXlsx(
  columns: readonly ImportColumnDefinition[],
  sheetName: string,
  guideLines: readonly string[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(sheetName)
  const textColumns = new Set([
    'employeeNo',
    'teacherNo',
    'studentNo',
    'targetEmployeeNo',
    'code',
    'parentCode',
  ])

  sheet.addRow(columns.map((column) => column.header))

  const header = sheet.getRow(1)

  header.eachCell((cell, colNumber) => {
    cell.font = { bold: true }
    sheet.getColumn(colNumber).width = 20

    const column = columns[colNumber - 1]

    if (column && textColumns.has(column.key)) cell.numFmt = '@'
  })

  const guide = workbook.addWorksheet('说明')

  guideLines.forEach((line, index) => {
    guide.getCell(index + 1, 1).value = line
  })

  return Buffer.from(await workbook.xlsx.writeBuffer())
}

export function buildGenericTemplateCsv(columns: readonly ImportColumnDefinition[]): Buffer {
  const header = columns.map((column) => column.header).join(',')

  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${header}\r\n`, 'utf8')])
}
