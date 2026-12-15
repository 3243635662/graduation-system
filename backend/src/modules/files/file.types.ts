import type { FileRecordItem } from '@graduation/shared'

import type { FilePurpose, FileStatus, StorageProvider } from '../../../generated/prisma/client.js'
import type { FileObjectModel } from '../../../generated/prisma/models.js'
import { toSizeBytesString } from '../storage/storage-size.util.js'

/** 对外文件元数据；不包含 objectKey、bucket、region、物理路径 */
export interface FileObjectDto {
  id: string
  originalName: string
  mimeType: string
  extension: string
  /** BigInt 统一转换为十进制字符串 */
  sizeBytes: string
  sha256: string | null
  purpose: FilePurpose
  status: FileStatus
  provider: StorageProvider
  uploadedAt: string | null
  createdAt: string
}

export function toFileObjectDto(file: FileObjectModel): FileObjectDto {
  return {
    id: file.id,
    originalName: file.originalName,
    mimeType: file.mimeType,
    extension: file.extension,
    sizeBytes: toSizeBytesString(file.sizeBytes),
    sha256: file.sha256,
    purpose: file.purpose,
    status: file.status,
    provider: file.provider,
    uploadedAt: file.uploadedAt?.toISOString() ?? null,
    createdAt: file.createdAt.toISOString(),
  }
}

export function toFileRecordDto(
  file: FileObjectModel & { uploadedBy?: { realName: string } | null },
): FileRecordItem {
  return {
    id: file.id,
    originalName: file.originalName,
    purpose: file.purpose,
    provider: file.provider,
    status: file.status,
    sizeBytes: toSizeBytesString(file.sizeBytes),
    uploadedById: file.uploadedById,
    uploadedByName: file.uploadedBy?.realName ?? '未知用户',
    isTemporary: file.isTemporary,
    createdAt: file.createdAt.toISOString(),
    uploadedAt: file.uploadedAt?.toISOString() ?? null,
    deletedAt: file.deletedAt?.toISOString() ?? null,
  }
}
