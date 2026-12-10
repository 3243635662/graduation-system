import { Module } from '@nestjs/common'

import { LocalStorageProvider } from './local/local-storage.provider.js'
import { QiniuStorageProvider } from './qiniu/qiniu-storage.provider.js'
import { StorageProviderRegistry } from './storage-provider.registry.js'
import { StorageProviderSelector } from './storage-provider.selector.js'
import { STORAGE_CONFIG, loadStorageConfig, type StorageConfig } from './storage.config.js'

/** 七牛 Provider 的注入令牌；未配置七牛时为 null，绝不静默替换成 LOCAL */
export const QINIU_STORAGE_PROVIDER = Symbol('QINIU_STORAGE_PROVIDER')

/**
 * 存储基础设施模块。
 *
 * - 只提供 Provider 注册、选择与适配器；
 * - 不依赖任何业务模块；
 * - LOCAL 始终注册；七牛仅在配置完整有效时注册；
 * - 默认 Provider 只决定新上传去向，历史文件按自身 provider 访问。
 */
@Module({
  providers: [
    { provide: STORAGE_CONFIG, useFactory: () => loadStorageConfig() },
    LocalStorageProvider,
    {
      provide: QINIU_STORAGE_PROVIDER,
      useFactory: (config: StorageConfig) =>
        config.qiniu === undefined ? null : new QiniuStorageProvider(config),
      inject: [STORAGE_CONFIG],
    },
    {
      provide: StorageProviderRegistry,
      useFactory: (local: LocalStorageProvider, qiniu: QiniuStorageProvider | null) => {
        const registry = new StorageProviderRegistry()
        registry.register(local)

        if (qiniu !== null) registry.register(qiniu)

        return registry
      },
      inject: [LocalStorageProvider, QINIU_STORAGE_PROVIDER],
    },
    StorageProviderSelector,
  ],
  exports: [
    STORAGE_CONFIG,
    QINIU_STORAGE_PROVIDER,
    LocalStorageProvider,
    StorageProviderRegistry,
    StorageProviderSelector,
  ],
})
export class StorageModule {}
