import type { StorageProviderCode, StorageSettingsDto } from '@graduation/shared'
import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common'

import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { StorageProviderRegistry } from '../storage/storage-provider.registry.js'
import { STORAGE_CONFIG, type StorageConfig } from '../storage/storage.config.js'

const STORAGE_PROVIDER_SETTING_KEY = 'storage.default_provider'

@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name)

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_CONFIG) private readonly config: StorageConfig,
    private readonly registry: StorageProviderRegistry,
    private readonly audit: AuditService,
  ) {}

  /** 进程启动时应用已持久化的存储选择；配置失效时保持环境变量默认值 */
  async onModuleInit(): Promise<void> {
    try {
      const setting = await this.prisma.systemSetting.findUnique({
        where: { key: STORAGE_PROVIDER_SETTING_KEY },
      })

      if (setting === null) return
      if (setting.value !== 'LOCAL' && setting.value !== 'QINIU_S3') return
      if (!this.registry.has(setting.value)) return

      this.config.defaultProvider = setting.value
    } catch (error) {
      // 迁移未执行或设置表不可用时，保持环境变量默认值，不阻断后端启动
      this.logger.warn(`读取存储设置失败，沿用环境变量默认值：${String(error)}`)
    }
  }

  getStorageSettings(): StorageSettingsDto {
    return {
      provider: this.config.defaultProvider,
      availableProviders: this.registry.list(),
      qiniuConfigured: this.registry.has('QINIU_S3'),
    }
  }

  async updateStorageProvider(
    provider: StorageProviderCode,
    actor: AuthUserContext,
  ): Promise<StorageSettingsDto> {
    if (!this.registry.has(provider)) {
      throw new BadRequestException('该存储方式未配置完整，无法切换')
    }

    if (this.config.defaultProvider !== provider) {
      await this.prisma.systemSetting.upsert({
        where: { key: STORAGE_PROVIDER_SETTING_KEY },
        create: { key: STORAGE_PROVIDER_SETTING_KEY, value: provider },
        update: { value: provider },
      })

      this.config.defaultProvider = provider

      await this.audit.record({
        actor: { type: 'USER', userId: actor.userId },
        action: 'system.storage_provider.update',
        targetType: 'SYSTEM_SETTING',
        targetId: STORAGE_PROVIDER_SETTING_KEY,
        after: { provider },
      })
    }

    return this.getStorageSettings()
  }
}
