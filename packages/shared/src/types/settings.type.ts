/** 行为验证码全局开关设置 */
export interface CaptchaSettingsDto {
  /** 是否启用行为验证码验证（默认启用） */
  enabled: boolean
}

/** 更新行为验证码全局开关 */
export interface UpdateCaptchaSettingsInput {
  enabled: boolean
}
