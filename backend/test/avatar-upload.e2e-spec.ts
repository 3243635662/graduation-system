import './fixtures/ensure-test-database.js'
import 'reflect-metadata'
import { PassThrough } from 'node:stream'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { AxiosInstance } from 'axios'
import { AxiosError } from 'axios'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { configureGlobalEnhancers } from '../src/common/configure-global-enhancers.js'
import { RateLimitGuard } from '../src/common/rate-limit/rate-limit.guard.js'
import { AccessTokenGuard } from '../src/modules/auth/guards/access-token.guard.js'
import { CoordinatorEligibilityService } from '../src/modules/profiles/coordinator-eligibility.service.js'
import { OrganizationScopeService } from '../src/modules/rbac/authorization/organization-scope.service.js'
import { PermissionService } from '../src/modules/rbac/authorization/permission.service.js'
import { PermissionsGuard } from '../src/modules/rbac/authorization/permissions.guard.js'
import { OrganizationService } from '../src/modules/rbac/organizations/organization.service.js'
import { AvatarStorageService } from '../src/modules/users/avatar-storage.service.js'
import { UpstreamUploadLimiter } from '../src/modules/users/streaming/upstream-upload-limiter.js'
import { UsersController } from '../src/modules/users/users.controller.js'
import { UsersService } from '../src/modules/users/users.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

describe('Users Avatar Streaming Upload (E2E)', () => {
  let app: INestApplication
  let mockHttpPost: ReturnType<typeof vi.fn>
  let dbAvatars: Map<string, string | null>
  let failDbUpdate = false

  beforeAll(async () => {
    dbAvatars = new Map([
      ['user-a', 'https://esaimg.cdn1.vip/i/old-a.webp'],
      ['user-b', 'https://esaimg.cdn1.vip/i/old-b.webp'],
    ])

    mockHttpPost = vi.fn()

    const mockPrisma = {
      user: {
        update: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string }
            data: { avatarUrl?: string | null }
          }) => {
            if (failDbUpdate) {
              throw new Error('DB connection lost')
            }
            if (data.avatarUrl !== undefined) {
              dbAvatars.set(where.id, data.avatarUrl)
            }
            return {
              id: where.id,
              email: `${where.id}@example.test`,
              phone: null,
              realName: '测试用户',
              avatarUrl: dbAvatars.get(where.id) ?? null,
              status: 'ACTIVE',
            }
          },
        ),
      },
    }

    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        UsersService,
        RateLimitGuard,
        {
          provide: UpstreamUploadLimiter,
          useFactory: () => new UpstreamUploadLimiter(10, 100, 5_000, 1000, 60_000),
        },
        {
          provide: AvatarStorageService,
          useFactory: (limiter: UpstreamUploadLimiter) =>
            new AvatarStorageService(limiter, { post: mockHttpPost } as unknown as AxiosInstance),
          inject: [UpstreamUploadLimiter],
        },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: OrganizationScopeService, useValue: {} },
        { provide: PermissionService, useValue: { hasPermission: vi.fn(async () => true) } },
        { provide: OrganizationService, useValue: {} },
        { provide: CoordinatorEligibilityService, useValue: {} },
      ],
    })
      .overrideGuard(AccessTokenGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => Record<string, unknown> }
        }) => {
          const req = ctx.switchToHttp().getRequest()
          const auth = req.headers as Record<string, string | undefined>
          if (!auth['authorization']?.startsWith('Bearer ')) {
            return false
          }
          const token = auth['authorization'].slice(7)
          req['user'] = { userId: token, sessionId: 'sess-1' }
          return true
        },
      })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile()

    app = moduleRef.createNestApplication()
    configureGlobalEnhancers(app)
    app.setGlobalPrefix('api')
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    failDbUpdate = false
    dbAvatars.set('user-a', 'https://esaimg.cdn1.vip/i/old-a.webp')
    dbAvatars.set('user-b', 'https://esaimg.cdn1.vip/i/old-b.webp')
    mockHttpPost.mockReset()
    mockHttpPost.mockImplementation(
      async (_url: string, form: PassThrough, config?: { signal?: AbortSignal }) => {
        // 消费 form 流以确保背压和流完成（form-data 为 CombinedStream，需显式 resume 才会流动）
        await new Promise<void>((resolve, reject) => {
          if (config?.signal?.aborted) {
            reject(new Error('aborted'))
            return
          }
          const onAbort = () => reject(new Error('aborted'))
          config?.signal?.addEventListener('abort', onAbort, { once: true })
          form.on('data', () => undefined)
          form.on('end', () => {
            config?.signal?.removeEventListener('abort', onAbort)
            resolve()
          })
          form.on('error', (err) => {
            config?.signal?.removeEventListener('abort', onAbort)
            reject(err)
          })
          form.resume()
        })
        return {
          status: 200,
          headers: {},
          data: {
            success: true,
            url: 'https://esaimg.cdn1.vip/i/new-avatar.webp',
            data: {
              url: 'https://esaimg.cdn1.vip/i/new-avatar.webp',
              filename: 'new-avatar.webp',
              storage_backend: 'local',
            },
          },
        }
      },
    )
  })

  it('未登录访问返回 401/403 并拒绝上传', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .attach('image', VALID_PNG, 'avatar.png')

    expect(res.status).toBe(403)
    expect(mockHttpPost).not.toHaveBeenCalled()
  })

  it('合法 PNG 流式上传成功并只更新当前用户头像', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .field('userId', 'user-b')
      .attach('image', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' })

    expect(res.status).toBe(200)
    expect(res.body.code).toBe(0)
    expect(res.body.data.avatarUrl).toBe('https://esaimg.cdn1.vip/i/new-avatar.webp')
    expect(dbAvatars.get('user-a')).toBe('https://esaimg.cdn1.vip/i/new-avatar.webp')
    expect(dbAvatars.get('user-b')).toBe('https://esaimg.cdn1.vip/i/old-b.webp')
  })

  it('拒绝伪造 MIME 的 SVG 文件并保留原头像', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    )
    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .attach('image', svg, { filename: 'fake.png', contentType: 'image/png' })

    expect(res.status).toBe(415)
    expect(mockHttpPost).not.toHaveBeenCalled()
    expect(dbAvatars.get('user-a')).toBe('https://esaimg.cdn1.vip/i/old-a.webp')
  })

  it('拒绝超过 2MB 的文件', async () => {
    const large = Buffer.alloc(2 * 1024 * 1024 + 1024, 0x11)
    VALID_PNG.copy(large, 0)

    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .attach('image', large, { filename: 'big.png', contentType: 'image/png' })

    expect(res.status).toBe(413)
    expect(dbAvatars.get('user-a')).toBe('https://esaimg.cdn1.vip/i/old-a.webp')
  })

  it('拒绝多文件上传', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .attach('image', VALID_PNG, 'a.png')
      .attach('image', VALID_PNG, 'b.png')

    expect(res.status).toBe(400)
    expect(dbAvatars.get('user-a')).toBe('https://esaimg.cdn1.vip/i/old-a.webp')
  })

  it('拒绝非法 multipart 请求', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .set('Content-Type', 'multipart/form-data; boundary=broken')
      .send('not-a-valid-multipart-body')

    expect(res.status).toBe(400)
  })

  it('图床返回 429 / 500 / 超时时正确映射且不更新数据库', async () => {
    mockHttpPost.mockResolvedValueOnce({
      status: 429,
      headers: { 'retry-after': '5' },
      data: { success: false, message: 'Too Many Requests' },
    })
    const res429 = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .attach('image', VALID_PNG, 'a.png')
    expect(res429.status).toBe(429)

    mockHttpPost.mockRejectedValueOnce(new AxiosError('timeout', 'ECONNABORTED'))
    const resTimeout = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .attach('image', VALID_PNG, 'a.png')
    expect(resTimeout.status).toBe(503)
    expect(dbAvatars.get('user-a')).toBe('https://esaimg.cdn1.vip/i/old-a.webp')
  })

  it('数据库更新失败时不返回错误的成功响应', async () => {
    failDbUpdate = true
    const res = await request(app.getHttpServer())
      .patch('/api/users/me/avatar')
      .set('Authorization', 'Bearer user-a')
      .attach('image', VALID_PNG, 'a.png')

    expect(res.status).toBe(500)
    expect(res.body.code).toBe(50000)
  })
})
