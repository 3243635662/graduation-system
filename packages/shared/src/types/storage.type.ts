/** 文件存储 Provider 编码 */
export type StorageProviderCode = 'LOCAL' | 'QINIU_S3'

/** 存储设置读取结果 */
export interface StorageSettingsDto {
  /** 当前新上传使用的 Provider */
  provider: StorageProviderCode
  /** 当前进程已注册、可切换的 Provider */
  availableProviders: StorageProviderCode[]
  /** 七牛配置是否完整可用 */
  qiniuConfigured: boolean
}

/** 存储设置更新请求 */
export interface UpdateStorageSettingsInput {
  provider: StorageProviderCode
}
