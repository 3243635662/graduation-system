import { registerFieldSchemas } from '@/validators/auth.schema'
import type { RegisterFormValues } from '@/validators/auth.schema'
import { computed, shallowRef, type Ref } from 'vue'

/**
 * 分步注册的流程状态与校验。
 *
 * 两步完成注册：先验证邮箱，再填写密码与花名册身份信息。
 *
 * 校验独立于字段的惰性提示：用户点「下一步」时必须真正阻止空值前进，
 * 因此这里用字段 schema 直接判断，不复用 lazyValidate 的「空值不提示」逻辑。
 */
export type RegisterValues = RegisterFormValues

const stepFields = [
  ['email', 'emailCode'],
  ['password', 'confirmPassword', 'identityNo', 'bindingCode'],
] as const satisfies ReadonlyArray<ReadonlyArray<keyof RegisterValues>>

export const REGISTER_STEP_COUNT = stepFields.length

export interface RegisterStepOption {
  titleKey: string
  descriptionKey: string
}

export const registerSteps: readonly RegisterStepOption[] = [
  { titleKey: 'registerForm.stepIdentity', descriptionKey: 'registerForm.stepIdentityDesc' },
  { titleKey: 'registerForm.stepSecurity', descriptionKey: 'registerForm.stepSecurityDesc' },
]

function isFieldValid(values: RegisterValues, name: keyof RegisterValues): boolean {
  const schema = registerFieldSchemas[name]
  if (!schema) return true

  if (!schema.safeParse(values[name]).success) return false

  // 跨字段规则与整表保持一致
  if (name === 'confirmPassword') return values.confirmPassword === values.password

  return true
}

export function useRegisterSteps(values: Readonly<Ref<RegisterValues>>) {
  const step = shallowRef(0)

  const isFirst = computed(() => step.value === 0)
  const isLast = computed(() => step.value === REGISTER_STEP_COUNT - 1)
  const titleKey = computed(() => registerSteps[step.value]?.titleKey ?? '')
  const descriptionKey = computed(() => registerSteps[step.value]?.descriptionKey ?? '')

  /** 返回当前步骤首个未通过校验的字段名；全部通过返回 null */
  function firstInvalidField(): (typeof stepFields)[number][number] | null {
    const names = stepFields[step.value] ?? []

    return names.find((name) => !isFieldValid(values.value, name)) ?? null
  }

  function validateCurrent(): boolean {
    return firstInvalidField() === null
  }

  function next(): boolean {
    if (!validateCurrent()) return false
    if (!isLast.value) step.value += 1

    return true
  }

  function previous(): void {
    if (!isFirst.value) step.value -= 1
  }

  function goTo(index: number): void {
    if (index >= 0 && index <= step.value) step.value = index
  }

  return {
    step,
    isFirst,
    isLast,
    titleKey,
    descriptionKey,
    validateCurrent,
    firstInvalidField,
    next,
    previous,
    goTo,
  }
}
