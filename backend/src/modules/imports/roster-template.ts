import ExcelJS from 'exceljs'

import { ROSTER_TEMPLATE_HEADERS } from './import.constants.js'

const TEMPLATE_SHEET_NAME = '学生名单'
const GUIDE_SHEET_NAME = '说明'

const GUIDE_LINES = [
  '1. 第一行为表头，必须与模板一致：学号、姓名、学院编码、专业编码、班级编码。',
  '2. 学号必填，且必须为文本格式（保留前导零）；数值格式的学号会被拒绝。',
  '3. 姓名建议填写，用于与系统记录核对；不一致的行不会导入。',
  '4. 学院/专业/班级编码可选；填写后会与学生当前归属核对，不一致的行不会导入。',
  '5. 导入不会创建账号：学号必须匹配已注册的学生档案。',
  '6. 不要使用公式单元格；导入不会执行任何公式。',
  '7. CSV 仅支持 UTF-8 编码（可带 BOM）。',
]

/** 生成 xlsx 模板：数据表只有表头，另附说明表 */
export async function buildRosterTemplateXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'graduation-system'

  const sheet = workbook.addWorksheet(TEMPLATE_SHEET_NAME)
  sheet.addRow([...ROSTER_TEMPLATE_HEADERS])
  sheet.columns = ROSTER_TEMPLATE_HEADERS.map((header) => ({ header, width: 18 }))
  sheet.getRow(1).font = { bold: true }
  // 学号列强制文本格式，避免 Excel 自动转数值丢失前导零
  sheet.getColumn(1).numFmt = '@'

  const guide = workbook.addWorksheet(GUIDE_SHEET_NAME)

  for (const line of GUIDE_LINES) guide.addRow([line])

  guide.getColumn(1).width = 96

  const buffer = await workbook.xlsx.writeBuffer()

  return Buffer.from(buffer as ArrayBuffer)
}

/** 生成 CSV 模板：带 UTF-8 BOM，Excel 打开不乱码 */
export function buildRosterTemplateCsv(): Buffer {
  const content = `${ROSTER_TEMPLATE_HEADERS.join(',')}\r\n`

  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(content, 'utf8')])
}
