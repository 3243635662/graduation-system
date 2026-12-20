import type { CaptchaSettingsDto } from '@graduation/shared'
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'

import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'

const CAPTCHA_ENABLED_SETTING_KEY = 'security.captcha.enabled'

/**
 * 行为验证码全局开关。
 *
 * - 持久化在 system_settings 表，默认启用（保持原有安全策略）；
 * - 进程内缓存开关值，修改时同步更新并写审计；
 * - 读取失败时保持默认启用，绝不因数据库异常绕过验证。
 */
@Injectable()
export class CaptchaSettingsService implements OnModuleInit {
  private readonly logger = new Logger(CaptchaSettingsService.name)
  private enabled = true
  private loaded = false
  private pendingLoad: Promise<void> | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureLoaded()
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return

    if (!this.pendingLoad) {
      this.pendingLoad = this.loadFromDatabase().finally(() => {
        this.pendingLoad = null
      })
    }

    await this.pendingLoad
  }

  private async loadFromDatabase(): Promise<void> {
    try {
      const setting = await this.prisma.systemSetting.findUnique({
        where: { key: CAPTCHA_ENABLED_SETTING_KEY },
      })

      if (setting) {
        if (setting.value === 'false') this.enabled = false
        else if (setting.value === 'true') this.enabled = true
      }

      this.loaded = true
    } catch (error) {
      // 迁移未执行或设置表不可用时保持默认启用，下次调用时重试读取
      this.logger.warn(`读取行为验证码开关失败，沿用默认启用：${String(error)}`)
    }
  }

  async isEnabled(): Promise<boolean> {
    await this.ensureLoaded()

    return this.enabled
  }

  async getSettings(): Promise<CaptchaSettingsDto> {
    await this.ensureLoaded()

    return { enabled: this.enabled }
  }

  async updateEnabled(enabled: boolean, actor: AuthUserContext): Promise<CaptchaSettingsDto> {
    await this.ensureLoaded()

    if (this.enabled !== enabled) {
      await this.prisma.systemSetting.upsert({
        where: { key: CAPTCHA_ENABLED_SETTING_KEY },
        create: { key: CAPTCHA_ENABLED_SETTING_KEY, value: String(enabled) },
        update: { value: String(enabled) },
      })

      this.enabled = enabled
      this.loaded = true

      await this.audit.record({
        actor: { type: 'USER', userId: actor.userId },
        action: 'system.captcha_setting.update',
        targetType: 'SYSTEM_SETTING',
        targetId: CAPTCHA_ENABLED_SETTING_KEY,
        after: { enabled },
      })
    }

    return { enabled: this.enabled }
  }
}
