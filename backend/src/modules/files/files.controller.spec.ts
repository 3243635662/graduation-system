import type { INestApplication } from '@nestjs/common'
import { UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { App } from 'supertest/types.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { FilesController } from './files.controller.js'
import { FilesService } from './files.service.js'

const dto = {
  id: '11111111-1111-4111-8111-111111111111',
  originalName: 'a.pdf',
  mimeType: 'application/pdf',
  extension: 'pdf',
  sizeBytes: '10',
  sha256: 'a'.repeat(64),
  purpose: 'GENERAL_ATTACHMENT',
  status: 'AVAILABLE',
  provider: 'LOCAL',
  uploadedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
}

describe('FilesController (HTTP guards)', () => {
  let app: INestApplication<App>
  const uploadFromMultipart = vi.fn().mockResolvedValue(dto)
  const deleteOwnedGeneralAttachment = vi.fn().mockResolvedValue({ ...dto, status: 'DELETED' })

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [
        {
          provide: FilesService,
          useValue: { uploadFromMultipart, deleteOwnedGeneralAttachment },
        },
      ],
    })
      .overrideGuard(AccessTokenGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: unknown } }
        }) => {
          const req = context.switchToHttp().getRequest()

          if (!req.user) {
            throw new UnauthorizedException({ code: 40101, message: '未登录' })
          }

          return true
        },
      })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()

    app = moduleRef.createNestApplication()
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  it('未认证用户不能上传', async () => {
    await request(app.getHttpServer()).post('/files?purpose=GENERAL_ATTACHMENT').expect(401)
  })

  it('登录用户上传时 uploadedById 来自登录态', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [
        {
          provide: FilesService,
          useValue: { uploadFromMultipart, deleteOwnedGeneralAttachment },
        },
      ],
    })
      .overrideGuard(AccessTokenGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: unknown } }
        }) => {
          context.switchToHttp().getRequest().user = { userId: 'u1', sessionId: 's1' }
          return true
        },
      })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()

    const authenticatedApp = moduleRef.createNestApplication()
    await authenticatedApp.init()

    try {
      await request(authenticatedApp.getHttpServer())
        .post('/files?purpose=GENERAL_ATTACHMENT')
        .expect(200)

      expect(uploadFromMultipart).toHaveBeenCalledWith(
        expect.objectContaining({ actorUserId: 'u1', purpose: 'GENERAL_ATTACHMENT' }),
      )
    } finally {
      await authenticatedApp.close()
    }
  })

  it('删除端点委托给 FilesService', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [
        {
          provide: FilesService,
          useValue: { uploadFromMultipart, deleteOwnedGeneralAttachment },
        },
      ],
    })
      .overrideGuard(AccessTokenGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: unknown } }
        }) => {
          context.switchToHttp().getRequest().user = { userId: 'u1', sessionId: 's1' }
          return true
        },
      })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()

    const authenticatedApp = moduleRef.createNestApplication()
    await authenticatedApp.init()

    try {
      await request(authenticatedApp.getHttpServer()).delete(`/files/${dto.id}`).expect(200)

      expect(deleteOwnedGeneralAttachment).toHaveBeenCalledWith(dto.id, 'u1')
    } finally {
      await authenticatedApp.close()
    }
  })
})
