import './fixtures/ensure-test-database.js'
import 'dotenv/config'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { hash } from 'argon2'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { AppModule } from '../src/app.module.js'
import { configureGlobalEnhancers } from '../src/common/configure-global-enhancers.js'
import { EmailCodeService } from '../src/modules/auth/email-code/email-code.service.js'
import { CaptchaService } from '../src/modules/captcha/captcha.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'
import { fakeCaptchaService } from './fixtures/captcha-service.js'

/**
 * 批次回收站端到端测试（独立测试库）。
 *
 * 邮箱验证码服务在此处以 stub 替换：不真实发邮件，
 * 只验证「永久删除必须走验证码校验」这一调用链。
 * 真实邮件发送不在自动化范围内。
 */
describe('毕业批次回收站 (e2e)', () => {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const password = 'RecycleE2E!123'
  const api = '/api'

  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let plainToken: string

  const emailCodeStub = {
    requestBatchPurgeCode: vi.fn().mockResolvedValue({ expiresIn: 120, resendAfter: 60 }),
    verifyAndConsumeBatchPurgeCode: vi.fn().mockResolvedValue(undefined),
  }

  async function createUser(label: string, roleCode?: string, scopeOrgUnitId?: string) {
    const user = await prisma.user.create({
      data: {
        email: `${label}-${suffix}@example.test`,
        passwordHash: await hash(password),
        realName: label,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    if (roleCode) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { code: roleCode },
        select: { id: true },
      })

      await prisma.userRole.create({
        data: {
          userId: user.id,
          roleId: role.id,
          scopeOrgUnitId: scopeOrgUnitId ?? null,
          scopeKey: scopeOrgUnitId ?? 'GLOBAL',
        },
      })
    }

    return user.id
  }

  async function login(identifier: string) {
    const response = await request(app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ identifier, password })

    expect([200, 201]).toContain(response.status)

    return response.body.data.accessToken as string
  }

  async function createBatch(code: string) {
    const response = await request(app.getHttpServer())
      .post(`${api}/graduation-batches`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ code, name: `回收站测试 ${code}`, academicYear: 2027 })
      .expect(201)

    return response.body.data.id as string
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailCodeService)
      .useValue(emailCodeStub)
      .overrideProvider(CaptchaService)
      .useValue(fakeCaptchaService)
      .compile()

    app = moduleFixture.createNestApplication()
    configureGlobalEnhancers(app)
    app.setGlobalPrefix('api')
    await app.init()

    prisma = app.get(PrismaService)

    const school = await prisma.organizationUnit.findFirstOrThrow({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    await createUser('recycle-admin', 'SCHOOL_ADMIN', school.id)
    await createUser('recycle-plain')

    token = await login(`recycle-admin-${suffix}@example.test`)
    plainToken = await login(`recycle-plain-${suffix}@example.test`)
  })

  afterAll(async () => {
    await app.close()
  })

  it('软删除 → 回收站 → 恢复 → 再次软删除 → 邮箱验证码永久删除', async () => {
    const batchId = await createBatch(`RC-${suffix}`)

    // 密码错误不能删除
    await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/soft-delete`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ password: 'wrong-password' })
      .expect(401)

    // 正确密码移入回收站
    await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/soft-delete`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ password })
      .expect(200)

    const list = await request(app.getHttpServer())
      .get(`${api}/graduation-batches?page=1&pageSize=100`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)

    expect(list.body.data.list.some((row: { id: string }) => row.id === batchId)).toBe(false)

    const recycled = await request(app.getHttpServer())
      .get(`${api}/graduation-batch-recycle-bin?page=1&pageSize=100`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)

    const item = recycled.body.data.list.find((row: { id: string }) => row.id === batchId)

    expect(item).toBeDefined()
    expect(item.daysLeft).toBeGreaterThanOrEqual(29)
    expect(typeof item.deletedAt).toBe('string')

    // 恢复
    await request(app.getHttpServer())
      .post(`${api}/graduation-batch-recycle-bin/${batchId}/restore`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)

    expect(
      await prisma.graduationBatch.findUnique({
        where: { id: batchId },
        select: { deletedAt: true },
      }),
    ).toMatchObject({ deletedAt: null })

    // 再次删除并永久删除
    await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/soft-delete`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ password })
      .expect(200)

    await request(app.getHttpServer())
      .post(`${api}/graduation-batch-recycle-bin/${batchId}/purge-code`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ hvTicket: 'e2e-ticket' })
      .expect(200)

    expect(emailCodeStub.requestBatchPurgeCode).toHaveBeenCalled()

    await request(app.getHttpServer())
      .post(`${api}/graduation-batch-recycle-bin/${batchId}/purge`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ emailCode: '123456' })
      .expect(200)

    expect(emailCodeStub.verifyAndConsumeBatchPurgeCode).toHaveBeenCalledWith(
      expect.objectContaining({ code: '123456' }),
    )
    expect(await prisma.graduationBatch.findUnique({ where: { id: batchId } })).toBeNull()
  })

  it('无权限账号不能软删除批次', async () => {
    const batchId = await createBatch(`RP-${suffix}`)

    await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/soft-delete`)
      .set({ Authorization: `Bearer ${plainToken}` })
      .send({ password })
      .expect(403)
  })

  it('超过 30 天的回收站记录在访问时自动永久清理', async () => {
    const batchId = await createBatch(`RX-${suffix}`)

    await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/soft-delete`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ password })
      .expect(200)

    const expiredAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)

    await prisma.graduationBatch.update({
      where: { id: batchId },
      data: { deletedAt: expiredAt },
    })

    await request(app.getHttpServer())
      .get(`${api}/graduation-batch-recycle-bin?page=1&pageSize=100`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)

    expect(await prisma.graduationBatch.findUnique({ where: { id: batchId } })).toBeNull()
  })
})
