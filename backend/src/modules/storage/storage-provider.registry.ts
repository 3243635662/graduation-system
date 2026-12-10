import { Injectable } from '@nestjs/common'

import type { StorageProvider } from '../../../generated/prisma/client.js'
import type { ObjectStorageProvider } from './object-storage.provider.js'
import { StorageProviderNotRegisteredError } from './storage.errors.js'

/**
 * Provider 注册表。
 *
 * 只保存"已注册的适配器"，不关心业务语义；
 * 读取老文件时必须按 FileObject.provider 从这里取，而非当前默认 Provider。
 */
@Injectable()
export class StorageProviderRegistry {
  private readonly providers = new Map<StorageProvider, ObjectStorageProvider>()

  register(provider: ObjectStorageProvider): void {
    this.providers.set(provider.provider, provider)
  }

  get(provider: StorageProvider): ObjectStorageProvider {
    const found = this.providers.get(provider)

    if (found === undefined) {
      throw new StorageProviderNotRegisteredError(provider)
    }

    return found
  }

  has(provider: StorageProvider): boolean {
    return this.providers.has(provider)
  }

  list(): StorageProvider[] {
    return [...this.providers.keys()]
  }
}
