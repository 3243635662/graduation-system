import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import { CaptchaSettingsService } from './captcha-settings.service.js'

function createHarness(options: { value?: string; findError?: Error } = {}) {
  const findUnique = vi.fn(async () => {
    if (options.findError) throw options.findError
    if (options.value === undefined) return null

    return { key: 'security.captcha.enabled', value: options.value }
  })
  const upsert = vi.fn(async () => ({ key: 'security.captcha.enabled', value: 'false' }))
  const audit = { record: vi.fn(async () => undefined) }
  const prisma = {
    systemSetting: { findUnique, upsert },
  } as unknown as PrismaService

  const service = new CaptchaSettingsService(prisma, audit as unknown as AuditService)

  return { service, findUnique, upsert, audit }
}

describe('CaptchaSettingsService', () => {
  it('未持久化时默认启用', async () => {
    const h = createHarness()

    expect(await h.service.isEnabled()).toBe(true)
    expect(await h.service.getSettings()).toEqual({ enabled: true })
  })

  it('读取已持久化的关闭状态', async () => {
    const h = createHarness({ value: 'false' })

    expect(await h.service.isEnabled()).toBe(false)
    expect(await h.service.getSettings()).toEqual({ enabled: false })
  })

  it('读取失败时保持默认启用（失败关闭）', async () => {
    const h = createHarness({ findError: new Error('db down') })

    expect(await h.service.isEnabled()).toBe(true)
  })

  it('更新开关时写入设置表并记录审计', async () => {
    const h = createHarness()
    const actor = { userId: 'admin-1', sessionId: 'session-1' }

    const result = await h.service.updateEnabled(false, actor)

    expect(result).toEqual({ enabled: false })
    expect(h.upsert).toHaveBeenCalledWith({
      where: { key: 'security.captcha.enabled' },
      create: { key: 'security.captcha.enabled', value: 'false' },
      update: { value: 'false' },
    })
    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { type: 'USER', userId: 'admin-1' },
        action: 'system.captcha_setting.update',
        targetType: 'SYSTEM_SETTING',
        targetId: 'security.captcha.enabled',
        after: { enabled: false },
      }),
    )
    expect(await h.service.isEnabled()).toBe(false)
  })

  it('开关值未变化时不重复写库和审计', async () => {
    const h = createHarness({ value: 'false' })
    const actor = { userId: 'admin-1', sessionId: 'session-1' }

    await h.service.updateEnabled(false, actor)

    expect(h.upsert).not.toHaveBeenCalled()
    expect(h.audit.record).not.toHaveBeenCalled()
  })
})
