import type { ImportRowEditSeed } from './import-job.service.js'

/** 前端提交的单元格改动：按物理行号 + 规范化字段名描述 */
export interface ImportRowEdit {
  rowNumber: number
  values: Record<string, string>
}

export interface ApplyRowEditsOptions {
  /** 允许编辑的规范化字段白名单，防止前端写入派生字段 */
  allowedKeys: readonly string[]
  /** 规范化字段 -> 原始表头，编辑时同步回写 rawData */
  headerByKey: Readonly<Record<string, string>>
  /** 这些字段的空字符串在 normalized 中保存为 null */
  nullableKeys?: readonly string[]
}

/**
 * 把单元格改动应用到预览行，返回可持久化的行种子。
 *
 * 只改原始字段，不触碰状态/错误码；校验结论一律由后续整批重校验生成。
 */
export function applyImportRowEdits<
  TRow extends {
    rowNumber: number
    rawData: unknown
    normalizedData: unknown
  },
>(
  rows: TRow[],
  edits: readonly ImportRowEdit[],
  options: ApplyRowEditsOptions,
): ImportRowEditSeed[] {
  if (edits.length === 0) return []

  const byRowNumber = new Map<number, ImportRowEdit>()

  for (const edit of edits) {
    if (!Number.isInteger(edit.rowNumber) || edit.rowNumber < 2) continue
    byRowNumber.set(edit.rowNumber, edit)
  }

  if (byRowNumber.size === 0) return []

  const nullable = new Set(options.nullableKeys ?? [])
  const allowed = new Set(options.allowedKeys)

  return rows.flatMap((row) => {
    const edit = byRowNumber.get(row.rowNumber)

    if (!edit) return []

    const raw = { ...((row.rawData ?? {}) as Record<string, string>) }
    const normalized = { ...((row.normalizedData ?? {}) as Record<string, unknown>) }
    let changed = false

    for (const [key, value] of Object.entries(edit.values)) {
      if (!allowed.has(key) || typeof value !== 'string') continue

      normalized[key] = nullable.has(key) && value.trim() === '' ? null : value

      const header = options.headerByKey[key]
      if (header) raw[header] = value
      raw[key] = value
      changed = true
    }

    return changed ? [{ rowNumber: row.rowNumber, raw, normalized }] : []
  })
}

/** 原始校验期错误：行内编辑无法修复，重校验时必须沿用旧结论 */
export const PARSE_LEVEL_ERROR_CODES: ReadonlySet<string> = new Set([
  'FILE_FORMAT_INVALID',
  'ENCODING_INVALID',
  'SHEET_COUNT_EXCEEDED',
  'ROW_LIMIT_EXCEEDED',
  'COLUMN_LIMIT_EXCEEDED',
  'HEADER_MISMATCH',
  'FORMULA_NOT_ALLOWED',
  'STUDENT_NO_NOT_TEXT',
])
