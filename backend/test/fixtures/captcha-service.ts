import { CaptchaSettingsService } from '../../src/modules/captcha/captcha-settings.service.js'
import { CaptchaService } from '../../src/modules/captcha/captcha.service.js'

/** E2E 测试用：跳过真实网络核验，只验证业务流程 */
export const fakeCaptchaService = {
  verifyTicket: async (): Promise<void> => undefined,
}

/** E2E 测试用：默认启用行为验证码 */
export const fakeCaptchaSettingsService = {
  isEnabled: async (): Promise<boolean> => true,
  getSettings: async () => ({ enabled: true }),
}

/** 手动装配 AuthController 的测试模块时直接加入 providers */
export const captchaTestProvider = {
  provide: CaptchaService,
  useValue: fakeCaptchaService,
}

export const captchaSettingsTestProvider = {
  provide: CaptchaSettingsService,
  useValue: fakeCaptchaSettingsService,
}
