import ExcelJS from 'exceljs'

import {
  ROSTER_HEADER_ALIASES,
  ROSTER_IMPORT_ERROR,
  type RosterColumnKey,
  type RosterImportLimits,
} from './import.constants.js'

/** 解析后的单行：保留 Excel/CSV 物理行号、原始值与规范化值 */
export interface ParsedRosterRow {
  /** 物理行号：表头为第 1 行，数据从第 2 行开始 */
  rowNumber: number
  sheetName: string | null
  raw: Record<string, string>
  normalized: {
    studentNo: string
    realName: string | null
    departmentCode: string | null
    majorCode: string | null
    classCode: string | null
  }
  /** 解析期错误（公式单元格、学号非文本等），业务校验前即判定为无效 */
  parseError: { code: string; message: string } | null
}

export interface ParseIssue {
  code: string
  message: string
  rowNumber: number | null
}

export interface ParsedRoster {
  sheetNames: string[]
  rows: ParsedRosterRow[]
  /** 文件级错误；非空表示整份文件不可用 */
  issues: ParseIssue[]
}

interface CellText {
  text: string
  isNumber: boolean
  isFormula: boolean
}

function emptyNormalized(): ParsedRosterRow['normalized'] {
  return {
    studentNo: '',
    realName: null,
    departmentCode: null,
    majorCode: null,
    classCode: null,
  }
}

function fileIssue(code: string, message: string, rowNumber: number | null = null): ParseIssue {
  return { code, message, rowNumber }
}

/**
 * 单元格取值。
 *
 * 公式单元格只识别、不执行：exceljs 不会计算公式，这里直接判定为非法，
 * 避免任何「公式结果被当成学号」的隐式行为。
 */
function readCell(value: unknown): CellText {
  if (value === null || value === undefined) return { text: '', isNumber: false, isFormula: false }

  if (typeof value === 'string') return { text: value, isNumber: false, isFormula: false }
  if (typeof value === 'number') return { text: String(value), isNumber: true, isFormula: false }
  if (typeof value === 'boolean') return { text: String(value), isNumber: false, isFormula: false }
  if (value instanceof Date) return { text: value.toISOString(), isNumber: false, isFormula: false }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>

    if ('formula' in record || 'sharedFormula' in record) {
      return { text: '', isNumber: false, isFormula: true }
    }

    if (Array.isArray(record['richText'])) {
      const parts = (record['richText'] as Array<{ text?: unknown }>).map((part) =>
        typeof part.text === 'string' ? part.text : '',
      )

      return { text: parts.join(''), isNumber: false, isFormula: false }
    }

    if (typeof record['text'] === 'string') {
      return { text: record['text'], isNumber: false, isFormula: false }
    }

    if (typeof record['result'] === 'string' || typeof record['result'] === 'number') {
      return { text: String(record['result']), isNumber: false, isFormula: false }
    }
  }

  // 兜底：无法识别的对象类型不参与业务取值，避免隐式字符串化
  return { text: '', isNumber: false, isFormula: false }
}

/** 表头映射：返回列索引 → 列键；出现未知列或重复列时抛文件级错误 */
function resolveHeaderMap(headerCells: CellText[]): {
  map: Map<number, RosterColumnKey>
  issue: ParseIssue | null
} {
  const map = new Map<number, RosterColumnKey>()
  const seen = new Set<RosterColumnKey>()

  for (let index = 0; index < headerCells.length; index += 1) {
    const header = headerCells[index]?.text.trim() ?? ''

    if (header === '') continue

    const key = ROSTER_HEADER_ALIASES[header]

    if (key === undefined) {
      return {
        map,
        issue: fileIssue(
          ROSTER_IMPORT_ERROR.HEADER_MISMATCH,
          `表头包含模板未定义的列：${header}`,
          1,
        ),
      }
    }

    if (seen.has(key)) {
      return {
        map,
        issue: fileIssue(ROSTER_IMPORT_ERROR.HEADER_MISMATCH, `表头重复：${header}`, 1),
      }
    }

    seen.add(key)
    map.set(index, key)
  }

  if (!seen.has('studentNo')) {
    return { map, issue: fileIssue(ROSTER_IMPORT_ERROR.HEADER_MISMATCH, '表头缺少必填列：学号', 1) }
  }

  return { map, issue: null }
}

function buildRow(
  cells: CellText[],
  headerMap: Map<number, RosterColumnKey>,
  rowNumber: number,
  sheetName: string | null,
): ParsedRosterRow {
  const raw: Record<string, string> = {}
  const normalized = emptyNormalized()
  let parseError: ParsedRosterRow['parseError'] = null

  for (const [index, key] of headerMap) {
    const cell = cells[index] ?? { text: '', isNumber: false, isFormula: false }
    const text = cell.text.trim()

    raw[key] = text

    if (cell.isFormula && parseError === null) {
      parseError = {
        code: ROSTER_IMPORT_ERROR.FORMULA_NOT_ALLOWED,
        message: `第 ${rowNumber} 行包含公式单元格，导入不执行公式，请改为纯文本`,
      }
    }

    if (key === 'studentNo') {
      normalized.studentNo = text

      if (cell.isNumber && parseError === null) {
        parseError = {
          code: ROSTER_IMPORT_ERROR.STUDENT_NO_NOT_TEXT,
          message: `第 ${rowNumber} 行学号为数值格式，会丢失前导零，请改为文本格式`,
        }
      }

      continue
    }

    normalized[key] = text === '' ? null : text
  }

  return { rowNumber, sheetName, raw, normalized, parseError }
}

function isEmptyRow(cells: CellText[]): boolean {
  return cells.every((cell) => cell.text.trim() === '')
}

/** 解析 CSV：仅接受 UTF-8，去 BOM，按 RFC 4180 处理引号与换行 */
export function parseCsvRoster(buffer: Buffer, limits: RosterImportLimits): ParsedRoster {
  const issues: ParseIssue[] = []
  let text: string

  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return {
      sheetNames: [],
      rows: [],
      issues: [
        fileIssue(
          ROSTER_IMPORT_ERROR.ENCODING_INVALID,
          'CSV 不是合法的 UTF-8 编码，请另存为 UTF-8 后重试',
        ),
      ],
    }
  }

  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)

  const matrix = parseCsvMatrix(text)

  if (matrix.length === 0) {
    return {
      sheetNames: [],
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, 'CSV 内容为空')],
    }
  }

  const headerCells = (matrix[0] ?? []).map((value) => ({
    text: value,
    isNumber: false,
    isFormula: false,
  }))

  if (headerCells.length > limits.maxColumns) {
    return {
      sheetNames: [],
      rows: [],
      issues: [
        fileIssue(
          ROSTER_IMPORT_ERROR.COLUMN_LIMIT_EXCEEDED,
          `列数超过上限 ${limits.maxColumns}`,
          1,
        ),
      ],
    }
  }

  const { map, issue } = resolveHeaderMap(headerCells)

  if (issue !== null) return { sheetNames: [], rows: [], issues: [issue] }

  const rows: ParsedRosterRow[] = []

  for (let index = 1; index < matrix.length; index += 1) {
    const line = matrix[index] ?? []

    if (line.every((value) => value.trim() === '')) continue

    if (rows.length >= limits.maxRows) {
      issues.push(
        fileIssue(
          ROSTER_IMPORT_ERROR.ROW_LIMIT_EXCEEDED,
          `数据行数超过上限 ${limits.maxRows}`,
          index + 1,
        ),
      )

      break
    }

    const cells = line.map((value) => ({ text: value, isNumber: false, isFormula: false }))

    rows.push(buildRow(cells, map, index + 1, null))
  }

  return { sheetNames: [], rows, issues }
}

/** 极简 RFC 4180 解析：支持引号、转义引号、CRLF/LF */
export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = []
  let current: string[] = []
  let field = ''
  let inQuotes = false

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        field += character
      }

      continue
    }

    if (character === '"') {
      inQuotes = true
      continue
    }

    if (character === ',') {
      current.push(field)
      field = ''
      continue
    }

    if (character === '\r') {
      if (text[index + 1] === '\n') index += 1

      current.push(field)
      rows.push(current)
      current = []
      field = ''
      continue
    }

    if (character === '\n') {
      current.push(field)
      rows.push(current)
      current = []
      field = ''
      continue
    }

    field += character
  }

  if (field !== '' || current.length > 0) {
    current.push(field)
    rows.push(current)
  }

  return rows
}

/** 解析 xlsx：只读取第一个工作表；公式不执行 */
export async function parseXlsxRoster(
  buffer: Buffer,
  limits: RosterImportLimits,
): Promise<ParsedRoster> {
  const workbook = new ExcelJS.Workbook()

  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0])
  } catch {
    return {
      sheetNames: [],
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, '无法解析 xlsx 文件')],
    }
  }

  const sheetNames = workbook.worksheets.map((sheet) => sheet.name)

  if (sheetNames.length === 0) {
    return {
      sheetNames,
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, 'xlsx 不包含任何工作表')],
    }
  }

  if (sheetNames.length > limits.maxSheets) {
    return {
      sheetNames,
      rows: [],
      issues: [
        fileIssue(
          ROSTER_IMPORT_ERROR.SHEET_COUNT_EXCEEDED,
          `工作表数量超过上限 ${limits.maxSheets}`,
        ),
      ],
    }
  }

  const sheet = workbook.worksheets[0]

  if (sheet === undefined) {
    return {
      sheetNames,
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, 'xlsx 不包含可读取的工作表')],
    }
  }

  if (sheet.columnCount > limits.maxColumns) {
    return {
      sheetNames,
      rows: [],
      issues: [
        fileIssue(
          ROSTER_IMPORT_ERROR.COLUMN_LIMIT_EXCEEDED,
          `列数超过上限 ${limits.maxColumns}`,
          1,
        ),
      ],
    }
  }

  const headerRow = sheet.getRow(1)
  const headerCells: CellText[] = []

  for (let column = 1; column <= sheet.columnCount; column += 1) {
    headerCells.push(readCell(headerRow.getCell(column).value))
  }

  const { map, issue } = resolveHeaderMap(headerCells)

  if (issue !== null) return { sheetNames, rows: [], issues: [issue] }

  const rows: ParsedRosterRow[] = []
  const issues: ParseIssue[] = []

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const cells: CellText[] = []

    for (let column = 1; column <= sheet.columnCount; column += 1) {
      cells.push(readCell(row.getCell(column).value))
    }

    if (isEmptyRow(cells)) continue

    if (rows.length >= limits.maxRows) {
      issues.push(
        fileIssue(
          ROSTER_IMPORT_ERROR.ROW_LIMIT_EXCEEDED,
          `数据行数超过上限 ${limits.maxRows}`,
          rowNumber,
        ),
      )

      break
    }

    rows.push(buildRow(cells, map, rowNumber, sheet.name))
  }

  return { sheetNames, rows, issues }
}

/** 按扩展名分发解析 */
export async function parseRosterSpreadsheet(
  buffer: Buffer,
  extension: string,
  limits: RosterImportLimits,
): Promise<ParsedRoster> {
  if (extension === 'csv') return parseCsvRoster(buffer, limits)

  if (extension === 'xlsx') return parseXlsxRoster(buffer, limits)

  return {
    sheetNames: [],
    rows: [],
    issues: [
      fileIssue(
        ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID,
        `不支持的文件扩展名：${extension || '(无)'}`,
      ),
    ],
  }
}
