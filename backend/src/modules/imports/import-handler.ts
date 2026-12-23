import type { ImportType } from '../../../generated/prisma/client.js'
import type { Prisma } from '../../../generated/prisma/client.js'
import type { ImportColumnDefinition, GenericParsedRow } from './generic-parser.js'

/** 导入处理器给出的单行校验结论 */
export interface ImportRowVerdict {
  status: 'VALID' | 'EXISTING' | 'INVALID'
  errorCode: string | null
  errorMessage: string | null
  /** 若该行对应唯一业务实体，回填其 ID 供去重与审计 */
  entityId?: string | null
}

export interface ImportPreviewContext {
  actorUserId: string
  batchId: string | null
  /** 已存在行是否按表格覆盖更新；目前仅教职工导入支持 */
  overwriteExisting?: boolean
}

export interface ImportConfirmContext {
  actorUserId: string
  batchId: string | null
  jobId: string
  /** 已存在行是否按表格覆盖更新；目前仅教职工导入支持 */
  overwriteExisting?: boolean
}

export interface ImportConfirmResult {
  insertedRows: number
  skippedRows: number
  /** 覆盖模式下按表格更新的已存在行数 */
  updatedRows?: number
}

/**
 * 统一导入处理器契约。
 *
 * 所有业务导入共用上传 / 解析 / 预览 / 确认 / 错误报告基础设施，
 * 但字段定义、校验规则和写入逻辑由各处理器独立实现，
 * 写入必须调用对应业务 Service，不得绕过规则直接批量 SQL。
 */
export interface ImportHandler {
  readonly type: ImportType
  readonly columns: readonly ImportColumnDefinition[]
  /** 模板说明页文案 */
  readonly guideLines: readonly string[]
  /** 是否必须指定毕业批次 */
  readonly requiresBatch: boolean
  /** 返回用于文件内去重的规范化 key；返回 null 表示该行不参与去重 */
  dedupeKey?(row: GenericParsedRow): string | null
  /** 预览阶段校验（只读，不写库） */
  validatePreview(
    rows: GenericParsedRow[],
    context: ImportPreviewContext,
  ): Promise<ImportRowVerdict[]>
  /** 确认阶段在事务内写入；返回插入/跳过行数 */
  confirm(
    rows: GenericParsedRow[],
    verdicts: ImportRowVerdict[],
    context: ImportConfirmContext,
    tx: Prisma.TransactionClient,
  ): Promise<ImportConfirmResult>
}
