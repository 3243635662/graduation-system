import { BadRequestException, UnauthorizedException } from '@nestjs/common'
import * as argon2 from 'argon2'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setupEmailCodeTestEnv } from '../../../../test/fixtures/test-env.js'
import type { PrismaService } from '../../../prisma/prisma.service.js'
import { EmailChangeService } from './email-change.service.js'

class FakeRedisClient {
  readonly hashes = new Map<string, Map<string, string>>()

  async hSet(key: string, fieldOrObject: string | Record<string, string>, value?: string) {
    const hash = this.hashes.get(key) ?? new Map<string, string>()

    if (typeof fieldOrObject === 'string') {
      hash.set(fieldOrObject, value ?? '')
    } else {
      for (const [field, fieldValue] of Object.entries(fieldOrObject)) hash.set(field, fieldValue)
    }

    this.hashes.set(key, hash)

    return hash.size
  }

  async hGetAll(key: string) {
    return Object.fromEntries(this.hashes.get(key) ?? [])
  }

  async expire() {
    return true
  }

  async del(key: string) {
    return this.hashes.delete(key) ? 1 : 0
  }
}

function errorCode(error: unknown): number | undefined {
  if (error instanceof BadRequestException || error instanceof UnauthorizedException) {
    return (error.getResponse() as { code?: number }).code
  }

  return undefined
}

async function expectErrorCode(task: Promise<unknown>, code: number): Promise<void> {
  try {
    await task
  } catch (error) {
    expect(errorCode(error)).toBe(code)

    return
  }

  throw new Error(`期望抛出错误码 ${code}`)
}

describe('EmailChangeService', () => {
  const userId = '11111111-1111-4111-8111-111111111111'
  let passwordHash: string
  let fakeRedis: FakeRedisClient
  let userRecord: {
    email: string | null
    emailVerifiedAt: Date | null
    passwordHash: string
    status: string
  }
  let updateUser: ReturnType<typeof vi.fn>
  let requestBindCode: ReturnType<typeof vi.fn>
  let verifyCode: ReturnType<typeof vi.fn>
  let service: EmailChangeService

  beforeEach(async () => {
    setupEmailCodeTestEnv('email-change-unit')
    passwordHash = await argon2.hash('current-password')
    fakeRedis = new FakeRedisClient()
    userRecord = {
      email: 'old@example.com',
      emailVerifiedAt: new Date(),
      passwordHash,
      status: 'ACTIVE',
    }
    updateUser = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(userRecord, data)
    })
    requestBindCode = vi.fn(async () => ({ expiresIn: 120, resendAfter: 60 }))
    verifyCode = vi.fn(async () => undefined)

    const prisma = {
      user: {
        findUnique: async () => userRecord,
        update: updateUser,
      },
    } as unknown as PrismaService

    const redisService = { getClient: () => fakeRedis } as never
    const emailCodeService = {
      requestBindEmailCode: requestBindCode,
      verifyAndConsumeBindEmailCode: verifyCode,
    } as never
    const authService = {
      getMe: async () => ({ id: userId, email: userRecord.email }),
    } as never

    service = new EmailChangeService(redisService, prisma, emailCodeService, authService)
  })

  it('密码错误时不发放令牌', async () => {
    await expect(service.verifyPassword(userId, 'wrong-password')).rejects.toMatchObject({
      response: { code: 40100 },
    })
    expect(fakeRedis.hashes.size).toBe(0)
  })

  it('未解绑时不能发送新邮箱验证码', async () => {
    const { changeToken } = await service.verifyPassword(userId, 'current-password')

    await expectErrorCode(
      service.requestBindCode(userId, changeToken, 'new@example.com', null),
      40014,
    )
    expect(requestBindCode).not.toHaveBeenCalled()
  })

  it('解绑后可校验并绑定新邮箱，令牌随即失效', async () => {
    const { changeToken } = await service.verifyPassword(userId, 'current-password')

    await expect(service.unbind(userId, changeToken)).resolves.toEqual({ email: null })
    expect(userRecord.email).toBeNull()
    expect(userRecord.emailVerifiedAt).toBeNull()

    await service.requestBindCode(userId, changeToken, 'new@example.com', null)
    expect(requestBindCode).toHaveBeenCalledWith({
      email: 'new@example.com',
      ip: null,
    })

    const result = await service.bind(userId, changeToken, 'new@example.com', '123456')
    expect(result.email).toBe('new@example.com')
    expect(verifyCode).toHaveBeenCalledWith({ email: 'new@example.com', code: '123456' })
    expect(fakeRedis.hashes.size).toBe(0)

    await expectErrorCode(service.bind(userId, changeToken, 'another@example.com', '654321'), 40014)
  })

  it('伪造令牌不能解绑邮箱', async () => {
    const { changeToken } = await service.verifyPassword(userId, 'current-password')

    const forgedToken = changeToken === 'a'.repeat(64) ? 'b'.repeat(64) : 'a'.repeat(64)

    await expectErrorCode(service.unbind(userId, forgedToken), 40015)
    expect(userRecord.email).toBe('old@example.com')
  })

  it('解绑后重复解绑不会再次写库', async () => {
    const { changeToken } = await service.verifyPassword(userId, 'current-password')

    await service.unbind(userId, changeToken)
    const callsAfterUnbind = updateUser.mock.calls.length

    await expectErrorCode(service.unbind(userId, changeToken), 40014)
    expect(updateUser).toHaveBeenCalledTimes(callsAfterUnbind)
  })

  it('取消换绑会清理令牌并恢复已解绑的原邮箱', async () => {
    const originalVerifiedAt = userRecord.emailVerifiedAt?.toISOString()
    const { changeToken } = await service.verifyPassword(userId, 'current-password')

    await service.unbind(userId, changeToken)
    expect(userRecord.email).toBeNull()

    const user = await service.cancel(userId, changeToken)

    expect(user.email).toBe('old@example.com')
    expect(userRecord.email).toBe('old@example.com')
    expect(userRecord.emailVerifiedAt?.toISOString()).toBe(originalVerifiedAt)
    expect(fakeRedis.hashes.size).toBe(0)
  })

  it('解绑前取消换绑不会改动邮箱', async () => {
    const { changeToken } = await service.verifyPassword(userId, 'current-password')
    const callsBeforeCancel = updateUser.mock.calls.length

    await service.cancel(userId, changeToken)

    expect(userRecord.email).toBe('old@example.com')
    expect(updateUser).toHaveBeenCalledTimes(callsBeforeCancel)
    expect(fakeRedis.hashes.size).toBe(0)
  })
})
