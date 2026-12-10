import path from 'node:path'

import type { FilePurpose } from '../../../generated/prisma/client.js'
import { DEFAULT_MAX_FILE_SIZE_BYTES } from './file.constants.js'

/** 通过文件头识别出的内容类别；text 仅用于无魔数的纯文本（如 CSV） */
export type FileKind = 'pdf' | 'jpeg' | 'png' | 'zip' | 'text'

export interface ResolvedFileType {
  kind: FileKind
  mimeType: string
  extension: string
}

export interface FileTypePolicy {
  purpose: FilePurpose
  maxSizeBytes: number
  isTemporary: boolean
  resolve: (kind: FileKind, extension: string) => ResolvedFileType | null
}

const ZIP_OFFICE_MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

function resolveType(kind: FileKind, extension: string): ResolvedFileType | null {
  switch (kind) {
    case 'pdf':
      return extension === 'pdf' ? { kind, mimeType: 'application/pdf', extension } : null

    case 'jpeg':
      return extension === 'jpg' || extension === 'jpeg'
        ? { kind, mimeType: 'image/jpeg', extension }
        : null

    case 'png':
      return extension === 'png' ? { kind, mimeType: 'image/png', extension } : null

    case 'zip': {
      const mimeType = ZIP_OFFICE_MIME[extension]

      return mimeType === undefined ? null : { kind, mimeType, extension }
    }

    case 'text':
      // CSV 只能是 UTF-8 文本；编码由业务解析器二次校验
      return extension === 'csv' ? { kind, mimeType: 'text/csv', extension } : null

    default:
      return null
  }
}

const GENERAL_ATTACHMENT_POLICY: FileTypePolicy = {
  purpose: 'GENERAL_ATTACHMENT',
  maxSizeBytes: DEFAULT_MAX_FILE_SIZE_BYTES,
  isTemporary: false,
  resolve: resolveType,
}

/** 学生名单导入源文件上限：5MB */
export const ROSTER_IMPORT_MAX_SIZE_BYTES = 5 * 1024 * 1024

/**
 * 学生名单导入源文件策略。
 *
 * 只允许 .xlsx（ZIP 容器）与 .csv（UTF-8 文本）；
 * .xlsm 等宏文件因扩展名不在白名单而被拒绝；
 * 临时文件：导入完成或取消后由业务模块删除物理对象。
 */
const STUDENT_BATCH_IMPORT_SOURCE_POLICY: FileTypePolicy = {
  purpose: 'STUDENT_BATCH_IMPORT_SOURCE',
  maxSizeBytes: ROSTER_IMPORT_MAX_SIZE_BYTES,
  isTemporary: true,
  resolve: resolveType,
}

/**
 * 解析文件用途策略。
 *
 * 通用上传端点只开放 GENERAL_ATTACHMENT；
 * 业务用途必须由对应业务模块完成授权后调用 FilesService.uploadFile()。
 */
export function resolveFilePolicy(purpose: string): FileTypePolicy | null {
  if (purpose === GENERAL_ATTACHMENT_POLICY.purpose) return GENERAL_ATTACHMENT_POLICY

  if (purpose === STUDENT_BATCH_IMPORT_SOURCE_POLICY.purpose) {
    return STUDENT_BATCH_IMPORT_SOURCE_POLICY
  }

  return null
}

/** 从原始文件名提取小写扩展名；非法或超长返回空字符串 */
export function sanitizeExtension(originalName: string): string {
  const extension = path
    .extname(originalName)
    .toLowerCase()
    .replace(/^\./, '')
    .replace(/[^a-z0-9]/g, '')

  return extension.length > 0 && extension.length <= 16 ? extension : ''
}

/** 去掉控制字符（不使用控制字符正则，避免 lint 报错） */
function stripControlCharacters(value: string): string {
  let result = ''

  for (const character of value) {
    const code = character.codePointAt(0) ?? 0

    if (code >= 0x20 && code !== 0x7f) {
      result += character
    }
  }

  return result
}

/** 只保留文件名，去掉控制字符与路径；用于展示与数据库记录，绝不用于物理路径 */
export function sanitizeOriginalName(originalName: string): string {
  const base = stripControlCharacters(path.basename(originalName)).trim()

  return (base || 'file').slice(0, 255)
}

/**
 * 客户端 MIME 只作为提示：允许 application/octet-stream 等通用值，
 * 其余必须与服务端识别结果一致。
 */
export function isClientMimeCompatible(
  clientMimeType: string | null | undefined,
  detectedMimeType: string,
): boolean {
  if (!clientMimeType?.trim()) return true

  const normalized = clientMimeType.trim().toLowerCase()

  if (normalized === 'application/octet-stream') return true

  return normalized === detectedMimeType.toLowerCase()
}
