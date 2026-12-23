import type { RegisterFormValues } from '@/validators/auth.schema'
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'

import { useRegisterSteps } from '../use-register-steps'

function values(overrides: Partial<RegisterFormValues> = {}): RegisterFormValues {
  return {
    email: '',
    emailCode: '',
    password: '',
    confirmPassword: '',
    identityNo: '',
    bindingCode: '',
    ...overrides,
  }
}

describe('useRegisterSteps', () => {
  it('空值不能进入下一步', () => {
    const steps = useRegisterSteps(ref(values()))

    expect(steps.next()).toBe(false)
    expect(steps.step.value).toBe(0)
  })

  it('邮箱已填、验证码为空时定位到 emailCode 字段', () => {
    const steps = useRegisterSteps(ref(values({ email: 'student@example.com' })))

    expect(steps.firstInvalidField()).toBe('emailCode')
    expect(steps.next()).toBe(false)
  })

  it('邮箱与验证码填好后可以进入密码步骤', () => {
    const steps = useRegisterSteps(
      ref(values({ email: 'student@example.com', emailCode: '123456' })),
    )

    expect(steps.next()).toBe(true)
    expect(steps.step.value).toBe(1)
  })

  it('密码不一致时不能提交第二步', () => {
    const steps = useRegisterSteps(
      ref(
        values({
          email: 'student@example.com',
          emailCode: '123456',
          password: 'password123',
          confirmPassword: 'different123',
          identityNo: '20240001',
          bindingCode: 'BIND-CODE-001',
        }),
      ),
    )
    steps.next()

    expect(steps.next()).toBe(false)
    expect(steps.step.value).toBe(1)
  })

  it('密码和花名册信息完整时可以完成第二步', () => {
    const steps = useRegisterSteps(
      ref(
        values({
          email: 'student@example.com',
          emailCode: '123456',
          password: 'password123',
          confirmPassword: 'password123',
          identityNo: '20240001',
          bindingCode: 'BIND-CODE-001',
        }),
      ),
    )
    steps.next()

    expect(steps.step.value).toBe(1)
    expect(steps.next()).toBe(true)
  })

  it('学号和激活码都是必填字段', () => {
    const current = values({
      email: 'student@example.com',
      emailCode: '123456',
      password: 'password123',
      confirmPassword: 'password123',
      identityNo: '20240001',
    })
    const state = ref(current)
    const steps = useRegisterSteps(state)

    steps.next()
    expect(steps.next()).toBe(false)

    state.value = { ...current, bindingCode: 'BIND-CODE-001' }
    expect(steps.next()).toBe(true)
  })

  it('只能回到已完成步骤，不能向前跳过', () => {
    const steps = useRegisterSteps(ref(values()))
    steps.goTo(2)

    expect(steps.step.value).toBe(0)
  })
})
