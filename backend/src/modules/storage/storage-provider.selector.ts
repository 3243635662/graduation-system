import { Injectable } from '@nestjs/common'

import type { StorageProvider } from '../../../generated/prisma/client.js'
import type { ObjectStorageProvider } from './object-storage.provider.js'
import { StorageProviderRegistry } from './storage-provider.registry.js'

/**
 * Provider 选择器。
 *
 * 默认 Provider 只影响新上传；读取既有对象必须使用对象自身记录的 provider。
 */
@Injectable()
export class StorageProviderSelector {
  constructor(private readonly registry: StorageProviderRegistry) {}

  select(provider: StorageProvider): ObjectStorageProvider {
    return this.registry.get(provider)
  }

  /** 按 FileObject.provider 选择；字段统一命名 provider */
  selectByFile(fileObject: { provider: StorageProvider }): ObjectStorageProvider {
    return this.select(fileObject.provider)
  }
}
