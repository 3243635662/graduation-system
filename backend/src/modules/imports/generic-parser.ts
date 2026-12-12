import ExcelJS from 'exceljs'

import { ROSTER_IMPORT_ERROR, type RosterImportLimits } from './import.constants.js'
import type { ParseIssue } from './spreadsheet.parser.js'

/** 通用导入模板列定义 */
export interface ImportColumnDefinition {
  /** 规范化后的键名 */
  key: string
  /** 表头文案 */
  header: string
  /** 额外可识别的表头别名 */
  aliases?: readonly string[]
  /** 是否允许为空 */
  required?: boolean
}

export interface GenericParsedRow {
  rowNumber: number
  sheetName: string | null
  raw: Record<string, string>
  normalized: Record<string, unknown>
  parseError: { code: string; message: string } | null
}

export interface GenericParsedFile {
  sheetNames: string[]
  rows: GenericParsedRow[]
  issues: ParseIssue[]
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '')
}

/** 表头 → 列定义；未识别的列不会进入 normalized */
function buildHeaderMap(headers: readonly string[], columns: readonly ImportColumnDefinition[]) {
  const map = new Map<string, ImportColumnDefinition>()

  for (const column of columns) {
    for (const alias of [column.header, ...(column.aliases ?? [])]) {
      map.set(normalizeHeader(alias), column)
    }
  }

  const indexes: Array<ImportColumnDefinition | null> = []

  for (const header of headers) {
    indexes.push(map.get(normalizeHeader(header)) ?? null)
  }

  return indexes
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString()

  if (typeof value === 'object') {
    const record = value as {
      text?: unknown
      result?: unknown
      richText?: Array<{ text?: string }>
    }

    if (typeof record.text === 'string') return record.text.trim()
    if (record.richText)
      return record.richText
        .map((item) => item.text ?? '')
        .join('')
        .trim()
    if ('result' in record) return cellText(record.result)
  }

  return ''
}

function buildRow(
  rowNumber: number,
  sheetName: string | null,
  cells: string[],
  headerIndexes: Array<ImportColumnDefinition | null>,
  columns: readonly ImportColumnDefinition[],
): GenericParsedRow {
  const raw: Record<string, string> = {}
  const normalized: Record<string, unknown> = {}
  const missing: string[] = []

  for (const column of columns) normalized[column.key] = null

  headerIndexes.forEach((column, index) => {
    if (!column) return

    const value = cells[index] ?? ''
    raw[column.key] = value
    normalized[column.key] = value === '' ? null : value
  })

  for (const column of columns) {
    if (column.required && (raw[column.key] ?? '') === '') missing.push(column.header)
  }

  return {
    rowNumber,
    sheetName,
    raw,
    normalized,
    parseError:
      missing.length > 0
        ? {
            code: ROSTER_IMPORT_ERROR.FIELD_REQUIRED,
            message: `缺少必填列：${missing.join('、')}`,
          }
        : null,
  }
}

/** 解析 xlsx；只读取第一个工作表，表头必须在第 1 行 */
async function parseXlsx(
  buffer: Buffer,
  columns: readonly ImportColumnDefinition[],
  limits: RosterImportLimits,
): Promise<GenericParsedFile> {
  const workbook = new ExcelJS.Workbook()

  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0])

  const sheet = workbook.worksheets[0]

  if (!sheet) {
    return {
      sheetNames: [],
      rows: [],
      issues: [
        {
          code: ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID,
          message: '文件不包含任何工作表',
          rowNumber: null,
        },
      ],
    }
  }

  const headerRow = sheet.getRow(1)
  const headers: string[] = []

  for (let column = 1; column <= Math.min(headerRow.cellCount, limits.maxColumns); column += 1) {
    headers.push(cellText(headerRow.getCell(column).value))
  }

  const headerIndexes = buildHeaderMap(headers, columns)
  const recognized = headerIndexes.filter((column) => column !== null)

  if (recognized.length === 0) {
    return {
      sheetNames: workbook.worksheets.map((item) => item.name),
      rows: [],
      issues: [
        {
          code: ROSTER_IMPORT_ERROR.HEADER_MISMATCH,
          message: '未识别到任何有效表头',
          rowNumber: 1,
        },
      ],
    }
  }

  const rows: GenericParsedRow[] = []
  const maxRow = Math.min(sheet.rowCount, limits.maxRows + 1)

  for (let rowNumber = 2; rowNumber <= maxRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const cells: string[] = []

    for (let column = 1; column <= headers.length; column += 1) {
      const cell = row.getCell(column)

      if (cell.formula || typeof cell.value === 'object') {
        cells.push(cellText(cell.value))
      } else {
        cells.push(cellText(cell.value))
      }
    }

    rows.push(buildRow(rowNumber, sheet.name, cells, headerIndexes, columns))
  }

  return { sheetNames: workbook.worksheets.map((item) => item.name), rows, issues: [] }
}

/** 解析带 BOM 的 CSV（RFC 4180 简化实现） */
function parseCsv(
  text: string,
  columns: readonly ImportColumnDefinition[],
  limits: RosterImportLimits,
): GenericParsedFile {
  const clean = text.replace(/^\uFEFF/, '')
  const records: string[][] = []
  let current: string[] = []
  let field = ''
  let quoted = false

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index]

    if (quoted) {
      if (char === '"' && clean[index + 1] === '"') {
        field += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
      } else {
        field += char
      }
      continue
    }

    if (char === '"') quoted = true
    else if (char === ',') {
      current.push(field)
      field = ''
    } else if (char === '\n') {
      current.push(field)
      records.push(current)
      current = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }

  if (field !== '' || current.length > 0) {
    current.push(field)
    records.push(current)
  }

  const headers = (records[0] ?? []).slice(0, limits.maxColumns)
  const headerIndexes = buildHeaderMap(headers, columns)
  const rows = records
    .slice(1, limits.maxRows + 1)
    .map((cells, index) => buildRow(index + 2, null, cells, headerIndexes, columns))

  return {
    sheetNames: [],
    rows,
    issues: headerIndexes.some((column) => column !== null)
      ? []
      : [
          {
            code: ROSTER_IMPORT_ERROR.HEADER_MISMATCH,
            message: '未识别到任何有效表头',
            rowNumber: 1,
          },
        ],
  }
}

/** 按扩展名解析 Excel / CSV 为通用行 */
export async function parseGenericSpreadsheet(
  buffer: Buffer,
  fileName: string,
  columns: readonly ImportColumnDefinition[],
  limits: RosterImportLimits,
): Promise<GenericParsedFile> {
  const lower = fileName.toLowerCase()

  if (lower.endsWith('.csv')) return parseCsv(buffer.toString('utf8'), columns, limits)
  if (lower.endsWith('.xlsx')) return parseXlsx(buffer, columns, limits)

  return {
    sheetNames: [],
    rows: [],
    issues: [
      {
        code: ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID,
        message: '仅支持 xlsx 或 csv 文件',
        rowNumber: null,
      },
    ],
  }
}
