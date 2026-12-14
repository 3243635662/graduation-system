import type { Readable } from 'node:stream'

import ExcelJS, { type Row } from 'exceljs'

import type {
  GenericParsedFile,
  GenericParsedRow,
  ImportColumnDefinition,
} from './generic-parser.js'
import {
  ROSTER_HEADER_ALIASES,
  ROSTER_IMPORT_ERROR,
  type RosterColumnKey,
  type RosterImportLimits,
} from './import.constants.js'
import type { ParsedRoster, ParsedRosterRow, ParseIssue } from './spreadsheet.parser.js'

// ---------------------------------------------------------------------------
// 共享最小结构
// ---------------------------------------------------------------------------

interface RosterCellText {
  text: string
  isNumber: boolean
  isFormula: boolean
}

interface StreamWorksheet extends AsyncIterable<Row> {
  readonly name: string
}

type CsvRowSink = (cells: string[], physicalRowNumber: number) => 'stop' | void

function fileIssue(code: string, message: string, rowNumber: number | null = null): ParseIssue {
  return { code, message, rowNumber }
}

function worksheetName(sheet: ExcelJS.stream.xlsx.WorksheetReader): string {
  return (sheet as unknown as StreamWorksheet).name ?? ''
}

// ---------------------------------------------------------------------------
// 名单（roster）语义：与 spreadsheet.parser.ts 保持一致
// ---------------------------------------------------------------------------

function emptyNormalized(): ParsedRosterRow['normalized'] {
  return {
    studentNo: '',
    realName: null,
    departmentCode: null,
    majorCode: null,
    classCode: null,
  }
}

/**
 * 与 spreadsheet.parser.ts 的 readCell 等价。
 *
 * 公式只识别不执行，并且优先于 result：只要 value 对象带有
 * `formula` / `sharedFormula` 键，立即判定为公式单元格。
 */
function readRosterValue(value: unknown): RosterCellText {
  if (value === null || value === undefined) {
    return { text: '', isNumber: false, isFormula: false }
  }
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

  return { text: '', isNumber: false, isFormula: false }
}

/** 读取流式 row 的单元格；只读取到 maxColumns + 1，足以判断列数超限 */
function readRosterRow(row: Row, maxColumns: number): RosterCellText[] {
  const count = Math.min(row.cellCount, maxColumns + 1)
  const cells: RosterCellText[] = []

  for (let column = 1; column <= count; column += 1) {
    cells.push(readRosterValue(row.getCell(column).value))
  }

  return cells
}

function resolveRosterHeaderMap(headerCells: RosterCellText[]): {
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
    return {
      map,
      issue: fileIssue(ROSTER_IMPORT_ERROR.HEADER_MISMATCH, '表头缺少必填列：学号', 1),
    }
  }

  return { map, issue: null }
}

function buildRosterRow(
  cells: RosterCellText[],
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

function isEmptyRosterRow(cells: RosterCellText[]): boolean {
  return cells.every((cell) => cell.text.trim() === '')
}

class CsvEncodingError extends Error {}

// ---------------------------------------------------------------------------
// 跨 chunk 的 RFC 4180 增量状态机
// ---------------------------------------------------------------------------

/**
 * 逐 chunk 解码并解析 CSV。
 *
 * - UTF-8 解码使用 TextDecoder 的 stream 模式，非法字节立即抛 CsvEncodingError。
 * - BOM 只在解码输出的第一个非空字符串开头剥离（可跨 chunk 拼齐）。
 * - `pendingQuote` 处理跨 chunk 的 `""` 转义；`skipLf` 处理跨 chunk 的 CRLF。
 * - `treatCrAsNewline=false` 时忽略裸 \r（generic-parser 的既有语义）。
 */
class IncrementalCsvParser {
  private readonly decoder: TextDecoder
  private field = ''
  private current: string[] = []
  private inQuotes = false
  private pendingQuote = false
  private skipLf = false
  private rowNumber = 1
  private bomPending = true
  private stopped = false

  constructor(
    fatal: boolean,
    private readonly treatCrAsNewline: boolean,
    private readonly sink: CsvRowSink,
  ) {
    this.decoder = new TextDecoder('utf-8', { fatal })
  }

  get isStopped(): boolean {
    return this.stopped
  }

  push(chunk: Uint8Array): void {
    if (this.stopped) return

    let text: string
    try {
      text = this.decoder.decode(chunk, { stream: true })
    } catch {
      throw new CsvEncodingError('invalid utf-8')
    }

    this.consume(text)
  }

  finish(): void {
    if (this.stopped) return

    let tail: string
    try {
      tail = this.decoder.decode()
    } catch {
      throw new CsvEncodingError('invalid utf-8')
    }

    this.consume(tail)
    if (this.stopped) return

    // 未闭合的引号按原解析器的逐字符逻辑处理：field 原样保留
    this.pendingQuote = false
    if (this.field !== '' || this.current.length > 0) this.emitRow()
  }

  private consume(text: string): void {
    if (text.length === 0) return

    let work = text
    if (this.bomPending) {
      this.bomPending = false
      if (work.charCodeAt(0) === 0xfeff) work = work.slice(1)
    }

    for (let index = 0; index < work.length; index += 1) {
      if (this.stopped) return
      const character = work[index] ?? ''

      if (this.pendingQuote) {
        this.pendingQuote = false
        if (character === '"') {
          this.field += '"'
          continue
        }
        this.inQuotes = false
      }

      if (this.skipLf) {
        this.skipLf = false
        if (character === '\n') continue
      }

      if (this.inQuotes) {
        if (character === '"') this.pendingQuote = true
        else this.field += character
        continue
      }

      if (character === '"') {
        this.inQuotes = true
      } else if (character === ',') {
        this.current.push(this.field)
        this.field = ''
      } else if (character === '\r') {
        if (this.treatCrAsNewline) {
          this.emitRow()
          this.skipLf = true
        }
      } else if (character === '\n') {
        this.emitRow()
      } else {
        this.field += character
      }
    }
  }

  private emitRow(): void {
    this.current.push(this.field)
    const cells = this.current
    this.current = []
    this.field = ''

    const physicalRowNumber = this.rowNumber
    this.rowNumber += 1

    if (this.sink(cells, physicalRowNumber) === 'stop') this.stopped = true
  }
}

async function consumeCsvStream(stream: Readable, parser: IncrementalCsvParser): Promise<void> {
  for await (const rawChunk of stream) {
    const chunk: Uint8Array =
      rawChunk instanceof Uint8Array ? rawChunk : Buffer.from(String(rawChunk), 'utf8')
    parser.push(chunk)
    if (parser.isStopped) return
  }
  parser.finish()
}

function asTextCells(cells: readonly string[]): RosterCellText[] {
  return cells.map((value) => ({ text: value, isNumber: false, isFormula: false }))
}

// ---------------------------------------------------------------------------
// parseRosterSpreadsheetStream
// ---------------------------------------------------------------------------

async function parseRosterCsvStream(
  stream: Readable,
  limits: RosterImportLimits,
): Promise<ParsedRoster> {
  let headerResolved = false
  let headerMap = new Map<number, RosterColumnKey>()
  let earlyResult: ParsedRoster | null = null
  let rowLimitReported = false
  const rows: ParsedRosterRow[] = []
  const issues: ParseIssue[] = []

  const parser = new IncrementalCsvParser(true, true, (cells, rowNumber) => {
    if (earlyResult !== null) return 'stop'

    if (!headerResolved) {
      headerResolved = true
      const headerCells = asTextCells(cells)

      if (headerCells.length > limits.maxColumns) {
        earlyResult = {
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
        return 'stop'
      }

      const resolved = resolveRosterHeaderMap(headerCells)
      headerMap = resolved.map
      if (resolved.issue !== null) {
        earlyResult = { sheetNames: [], rows: [], issues: [resolved.issue] }
        return 'stop'
      }

      return
    }

    if (cells.every((value) => value.trim() === '')) return

    if (rows.length >= limits.maxRows) {
      if (!rowLimitReported) {
        issues.push(
          fileIssue(
            ROSTER_IMPORT_ERROR.ROW_LIMIT_EXCEEDED,
            `数据行数超过上限 ${limits.maxRows}`,
            rowNumber,
          ),
        )
        rowLimitReported = true
      }
      return 'stop'
    }

    rows.push(buildRosterRow(asTextCells(cells), headerMap, rowNumber, null))
  })

  try {
    await consumeCsvStream(stream, parser)
  } catch (error) {
    if (error instanceof CsvEncodingError) {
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
    throw error
  }

  if (earlyResult !== null) return earlyResult

  if (!headerResolved) {
    return {
      sheetNames: [],
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, 'CSV 内容为空')],
    }
  }

  return { sheetNames: [], rows, issues }
}

async function parseRosterXlsxStream(
  stream: Readable,
  limits: RosterImportLimits,
): Promise<ParsedRoster> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(stream, {})

  let sheetNames: string[] = []
  let headerIssue: ParseIssue | null = null
  let columnIssue: ParseIssue | null = null
  let rowLimitReported = false
  const rows: ParsedRosterRow[] = []
  const issues: ParseIssue[] = []

  try {
    for await (const sheet of reader) {
      const name = worksheetName(sheet)
      sheetNames.push(name)

      if (sheetNames.length !== 1) {
        // 非首个工作表只需 drain；旧实现同样只解析第一个工作表的数据
        for await (const row of sheet) void row
        continue
      }

      let headerResolved = false
      let headerMap = new Map<number, RosterColumnKey>()

      for await (const row of sheet) {
        if (row.cellCount > limits.maxColumns && columnIssue === null) {
          columnIssue = fileIssue(
            ROSTER_IMPORT_ERROR.COLUMN_LIMIT_EXCEEDED,
            `列数超过上限 ${limits.maxColumns}`,
            1,
          )
        }

        const cells = readRosterRow(row, limits.maxColumns)

        if (!headerResolved) {
          headerResolved = true

          if (row.number !== 1) {
            const resolved = resolveRosterHeaderMap([])
            if (resolved.issue !== null) headerIssue = resolved.issue
            continue
          }

          if (cells.length > limits.maxColumns && columnIssue === null) {
            columnIssue = fileIssue(
              ROSTER_IMPORT_ERROR.COLUMN_LIMIT_EXCEEDED,
              `列数超过上限 ${limits.maxColumns}`,
              1,
            )
          }

          const resolved = resolveRosterHeaderMap(cells)
          headerMap = resolved.map
          if (resolved.issue !== null) headerIssue = resolved.issue
          continue
        }

        if (headerIssue !== null) continue
        if (isEmptyRosterRow(cells)) continue

        if (rows.length >= limits.maxRows) {
          if (!rowLimitReported) {
            issues.push(
              fileIssue(
                ROSTER_IMPORT_ERROR.ROW_LIMIT_EXCEEDED,
                `数据行数超过上限 ${limits.maxRows}`,
                row.number,
              ),
            )
            rowLimitReported = true
          }
          continue
        }

        rows.push(buildRosterRow(cells, headerMap, row.number, name))
      }

      if (!headerResolved) {
        const resolved = resolveRosterHeaderMap([])
        if (resolved.issue !== null) headerIssue = resolved.issue
      }
    }
  } catch {
    return {
      sheetNames: [],
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, '无法解析 xlsx 文件')],
    }
  }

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

  if (columnIssue !== null) return { sheetNames, rows: [], issues: [columnIssue] }
  if (headerIssue !== null) return { sheetNames, rows: [], issues: [headerIssue] }

  return { sheetNames, rows, issues }
}

export async function parseRosterSpreadsheetStream(
  stream: Readable,
  extension: string,
  limits: RosterImportLimits,
): Promise<ParsedRoster> {
  if (extension === 'csv') return parseRosterCsvStream(stream, limits)
  if (extension === 'xlsx') return parseRosterXlsxStream(stream, limits)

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

// ---------------------------------------------------------------------------
// 通用导入语义：与 generic-parser.ts 保持一致
// ---------------------------------------------------------------------------

function normalizeGenericHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '')
}

function buildGenericHeaderMap(
  headers: readonly string[],
  columns: readonly ImportColumnDefinition[],
): Array<ImportColumnDefinition | null> {
  const map = new Map<string, ImportColumnDefinition>()

  for (const column of columns) {
    for (const alias of [column.header, ...(column.aliases ?? [])]) {
      map.set(normalizeGenericHeader(alias), column)
    }
  }

  return headers.map((header) => map.get(normalizeGenericHeader(header)) ?? null)
}

function genericCellText(value: unknown): string {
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
    if (record.richText) {
      return record.richText
        .map((item) => item.text ?? '')
        .join('')
        .trim()
    }
    if ('result' in record) return genericCellText(record.result)
  }

  return ''
}

function buildGenericRow(
  rowNumber: number,
  sheetName: string | null,
  cells: readonly string[],
  headerIndexes: readonly (ImportColumnDefinition | null)[],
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

function genericHeaderMismatch(): ParseIssue {
  return fileIssue(ROSTER_IMPORT_ERROR.HEADER_MISMATCH, '未识别到任何有效表头', 1)
}

async function parseGenericCsvStream(
  stream: Readable,
  columns: readonly ImportColumnDefinition[],
  limits: RosterImportLimits,
): Promise<GenericParsedFile> {
  const records: string[][] = []

  // 旧实现使用非 fatal 的 utf8 解码，因此这里保持 fatal:false。
  const parser = new IncrementalCsvParser(false, false, (cells) => {
    if (records.length <= limits.maxRows) records.push(cells)
  })

  await consumeCsvStream(stream, parser)

  const headers = (records[0] ?? []).slice(0, limits.maxColumns)
  const headerIndexes = buildGenericHeaderMap(headers, columns)
  const recognized = headerIndexes.some((column) => column !== null)

  const rows = records
    .slice(1)
    .map((cells, index) => buildGenericRow(index + 2, null, cells, headerIndexes, columns))

  return { sheetNames: [], rows, issues: recognized ? [] : [genericHeaderMismatch()] }
}

async function parseGenericXlsxStream(
  stream: Readable,
  columns: readonly ImportColumnDefinition[],
  limits: RosterImportLimits,
): Promise<GenericParsedFile> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(stream, {})
  const sheetNames: string[] = []
  const rows: GenericParsedRow[] = []
  const maxDataRow = limits.maxRows + 1
  let headerMismatch = false

  for await (const sheet of reader) {
    const name = worksheetName(sheet)
    sheetNames.push(name)

    if (sheetNames.length !== 1) {
      for await (const row of sheet) void row
      continue
    }

    let headerIndexes: Array<ImportColumnDefinition | null> = []
    let headerSeen = false
    let expectedRowNumber = 2
    let lastRowNumber = 1

    for await (const row of sheet) {
      lastRowNumber = Math.max(lastRowNumber, row.number)

      if (!headerSeen) {
        headerSeen = true

        if (row.number !== 1) {
          headerIndexes = buildGenericHeaderMap([], columns)
          headerMismatch = true
          continue
        }

        const count = Math.min(row.cellCount, limits.maxColumns)
        const headers: string[] = []
        for (let column = 1; column <= count; column += 1) {
          headers.push(genericCellText(row.getCell(column).value))
        }

        headerIndexes = buildGenericHeaderMap(headers, columns)
        if (!headerIndexes.some((column) => column !== null)) headerMismatch = true
        continue
      }

      if (row.number < 2) continue

      while (expectedRowNumber < row.number && expectedRowNumber <= maxDataRow) {
        rows.push(buildGenericRow(expectedRowNumber, name, [], headerIndexes, columns))
        expectedRowNumber += 1
      }

      if (expectedRowNumber > maxDataRow) continue

      const cells: string[] = []
      for (let column = 1; column <= headerIndexes.length; column += 1) {
        cells.push(genericCellText(row.getCell(column).value))
      }

      rows.push(buildGenericRow(row.number, name, cells, headerIndexes, columns))
      expectedRowNumber = row.number + 1
    }

    if (!headerSeen) {
      headerIndexes = buildGenericHeaderMap([], columns)
      headerMismatch = true
    }

    const finalRow = Math.min(lastRowNumber, maxDataRow)
    while (expectedRowNumber <= finalRow) {
      rows.push(buildGenericRow(expectedRowNumber, name, [], headerIndexes, columns))
      expectedRowNumber += 1
    }
  }

  if (sheetNames.length === 0 || sheetNames[0] === undefined) {
    return {
      sheetNames: [],
      rows: [],
      issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, '文件不包含任何工作表')],
    }
  }

  if (headerMismatch) return { sheetNames, rows: [], issues: [genericHeaderMismatch()] }

  return { sheetNames, rows, issues: [] }
}

export async function parseGenericSpreadsheetStream(
  stream: Readable,
  fileName: string,
  columns: readonly ImportColumnDefinition[],
  limits: RosterImportLimits,
): Promise<GenericParsedFile> {
  const lower = fileName.toLowerCase()

  if (lower.endsWith('.csv')) return parseGenericCsvStream(stream, columns, limits)
  if (lower.endsWith('.xlsx')) return parseGenericXlsxStream(stream, columns, limits)

  return {
    sheetNames: [],
    rows: [],
    issues: [fileIssue(ROSTER_IMPORT_ERROR.FILE_FORMAT_INVALID, '仅支持 xlsx 或 csv 文件')],
  }
}
