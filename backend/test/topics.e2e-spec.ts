import './fixtures/ensure-test-database.js'
import { PermissionCode } from '@graduation/shared'
import type { ExecutionContext, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { configureGlobalEnhancers } from '../src/common/configure-global-enhancers.js'
import { AuditService } from '../src/modules/audit/audit.service.js'
import { AccessTokenGuard } from '../src/modules/auth/guards/access-token.guard.js'
import type { AuthenticatedRequest } from '../src/modules/auth/types/auth-user.type.js'
import { OrganizationScopeService } from '../src/modules/rbac/authorization/organization-scope.service.js'
import { PermissionService } from '../src/modules/rbac/authorization/permission.service.js'
import { PermissionsGuard } from '../src/modules/rbac/authorization/permissions.guard.js'
import { TopicsController } from '../src/modules/topics/topics.controller.js'
import { TopicsService } from '../src/modules/topics/topics.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 课题模块 HTTP 层 E2E。
 *
 * 为保持测试自包含，使用独立 TestingModule 只注册 TopicsController / TopicsService，
 * 并覆盖认证、权限、范围、审计与 Prisma 依赖；fake Prisma 在本文件内内联实现。
 */

type Where = Record<string, unknown>

interface FakeTopic {
  id: string
  batchId: string
  teacherProfileId: string
  code: string
  status: string
  currentVersion: number
  publishedVersion: number | null
  submittedAt: Date | null
  publishedAt: Date | null
  closedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface FakeVersion {
  id: string
  topicId: string
  version: number
  title: string
  abstract: string
  category: string | null
  researchDirection: string | null
  objectives: string | null
  requirements: string | null
  expectedResults: string | null
  changeNote: string | null
  operatorUserId: string
  status: string
  submittedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface FakeReview {
  id: string
  topicVersionId: string
  reviewerUserId: string
  decision: string
  comment: string | null
  reviewedAt: Date
}

const BATCH_ID = '00000000-0000-4000-8000-000000000001'
const TEACHER_A_PROFILE_ID = '00000000-0000-4000-8000-0000000000a1'
const TEACHER_B_PROFILE_ID = '00000000-0000-4000-8000-0000000000a2'
const CREATED_AT = new Date('2026-01-01T00:00:00.000Z')

const rolesByUser = new Map<string, string>([
  ['teacher-a', 'TEACHER'],
  ['teacher-b', 'TEACHER'],
  ['admin', 'SCHOOL_ADMIN'],
  ['student', 'STUDENT'],
])

function matches(row: Record<string, unknown>, where: Where): boolean {
  for (const [key, expected] of Object.entries(where)) {
    if (expected === undefined) continue

    if (key === 'OR') {
      if (!(expected as Where[]).some((option) => matches(row, option))) return false
      continue
    }

    const actual = row[key]

    if (
      expected !== null &&
      typeof expected === 'object' &&
      !Array.isArray(expected) &&
      !(expected instanceof Date)
    ) {
      const condition = expected as Where

      if ('in' in condition) {
        if (!(condition['in'] as unknown[]).includes(actual)) return false
        continue
      }

      if ('notIn' in condition) {
        if ((condition['notIn'] as unknown[]).includes(actual)) return false
        continue
      }

      if ('not' in condition) {
        if (condition['not'] === null && (actual === null || actual === undefined)) return false
        if (condition['not'] !== null && actual === condition['not']) return false
        continue
      }

      if ('contains' in condition) {
        if (typeof actual !== 'string' || !actual.includes(String(condition['contains']))) {
          return false
        }
        continue
      }

      if ('some' in condition) {
        if (
          !(actual as Record<string, unknown>[]).some((item) =>
            matches(item, condition['some'] as Where),
          )
        ) {
          return false
        }
        continue
      }

      if (actual && typeof actual === 'object' && !Array.isArray(actual)) {
        if (!matches(actual as Record<string, unknown>, condition)) return false
        continue
      }

      return false
    }

    if (actual !== expected) return false
  }

  return true
}

function createFakePrisma() {
  let sequence = 0
  const nextId = () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`

  const topics: FakeTopic[] = []
  const versions: FakeVersion[] = []
  const reviews: FakeReview[] = []
  const batches = [
    { id: BATCH_ID, code: 'B2026', name: '2026 届毕业设计', status: 'ACTIVE', deletedAt: null },
  ]
  const teacherProfiles = [
    {
      id: TEACHER_A_PROFILE_ID,
      userId: 'teacher-a',
      teacherNo: 'T-A',
      teacherName: '教师A',
      orgUnitId: 'org-dept-a',
    },
    {
      id: TEACHER_B_PROFILE_ID,
      userId: 'teacher-b',
      teacherNo: 'T-B',
      teacherName: '教师B',
      orgUnitId: 'org-dept-b',
    },
  ]
  const users = [
    { id: 'teacher-a', realName: '教师A' },
    { id: 'teacher-b', realName: '教师B' },
    { id: 'admin', realName: '审核管理员' },
    { id: 'student', realName: '学生' },
  ]

  const decorate = (topic: FakeTopic) => {
    const profile = teacherProfiles.find((item) => item.id === topic.teacherProfileId)
    const batch = batches.find((item) => item.id === topic.batchId)
    const topicVersions = versions
      .filter((item) => item.topicId === topic.id)
      .toSorted((a, b) => a.version - b.version)
    const topicReviews = reviews
      .filter((item) => topicVersions.some((version) => version.id === item.topicVersionId))
      .map((item) => {
        const version = topicVersions.find((candidate) => candidate.id === item.topicVersionId)!

        return {
          ...item,
          version: { version: version.version },
          reviewer: { realName: '审核管理员' },
        }
      })

    return {
      ...topic,
      batch: { code: batch?.code ?? '', name: batch?.name ?? '' },
      teacherProfile: {
        id: profile?.id ?? topic.teacherProfileId,
        teacherNo: profile?.teacherNo ?? '',
        personnelProfile: {
          primaryOrganizationUnitId: profile?.orgUnitId ?? '',
          user: { realName: profile?.teacherName ?? '' },
        },
      },
      versions: topicVersions,
      reviews: topicReviews,
    }
  }

  const prisma = {
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(prisma)),
    graduationBatch: {
      findFirst: vi.fn(
        async ({ where }: { where: Where }) =>
          batches.find((item) => matches(item as unknown as Record<string, unknown>, where)) ??
          null,
      ),
      findUnique: vi.fn(
        async ({ where }: { where: Where }) =>
          batches.find((item) => matches(item as unknown as Record<string, unknown>, where)) ??
          null,
      ),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        batches.filter((item) => matches(item as unknown as Record<string, unknown>, where)),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          batches.filter((item) => matches(item as unknown as Record<string, unknown>, where))
            .length,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data })),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    teacherProfile: {
      findFirst: vi.fn(async ({ where }: { where: Where }) => {
        const nested = where['personnelProfile'] as Where | undefined
        const userId = nested?.['userId']
        const profile = teacherProfiles.find((item) => item.userId === userId)

        return profile ? { id: profile.id } : null
      }),
      findUnique: vi.fn(
        async ({ where }: { where: Where }) =>
          teacherProfiles.find((item) =>
            matches(item as unknown as Record<string, unknown>, where),
          ) ?? null,
      ),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        teacherProfiles.filter((item) =>
          matches(item as unknown as Record<string, unknown>, where),
        ),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          teacherProfiles.filter((item) =>
            matches(item as unknown as Record<string, unknown>, where),
          ).length,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data })),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    user: {
      findUnique: vi.fn(
        async ({ where }: { where: Where }) =>
          users.find((item) => matches(item as unknown as Record<string, unknown>, where)) ?? null,
      ),
      findFirst: vi.fn(
        async ({ where }: { where: Where }) =>
          users.find((item) => matches(item as unknown as Record<string, unknown>, where)) ?? null,
      ),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        users.filter((item) => matches(item as unknown as Record<string, unknown>, where)),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          users.filter((item) => matches(item as unknown as Record<string, unknown>, where)).length,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data })),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    topic: {
      findUnique: vi.fn(async ({ where }: { where: Where }) => {
        const topic = topics.find((item) =>
          matches(item as unknown as Record<string, unknown>, where),
        )

        return topic ? decorate(topic) : null
      }),
      findMany: vi.fn(
        async ({ where, skip, take }: { where: Where; skip?: number; take?: number }) =>
          topics
            .map((item) => decorate(item))
            .filter((item) => matches(item as unknown as Record<string, unknown>, where))
            .slice(skip ?? 0, (skip ?? 0) + (take ?? Number.MAX_SAFE_INTEGER)),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          topics
            .map((item) => decorate(item))
            .filter((item) => matches(item as unknown as Record<string, unknown>, where)).length,
      ),
      create: vi.fn(async ({ data }: { data: Partial<FakeTopic> }) => {
        const row: FakeTopic = {
          id: nextId(),
          batchId: data.batchId ?? '',
          teacherProfileId: data.teacherProfileId ?? '',
          code: data.code ?? '',
          status: data.status ?? 'DRAFT',
          currentVersion: data.currentVersion ?? 1,
          publishedVersion: data.publishedVersion ?? null,
          submittedAt: null,
          publishedAt: null,
          closedAt: null,
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        }

        topics.push(row)

        return row
      }),
      update: vi.fn(async ({ where, data }: { where: Where; data: Partial<FakeTopic> }) => {
        const topic = topics.find((item) =>
          matches(item as unknown as Record<string, unknown>, where),
        )

        if (!topic) throw new Error('topic not found')
        Object.assign(topic, data)

        return topic
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<FakeTopic> }) => {
        let count = 0

        for (const topic of topics) {
          if (!matches(decorate(topic) as unknown as Record<string, unknown>, where)) continue

          Object.assign(topic, data)
          count += 1
        }

        return { count }
      }),
    },
    topicVersion: {
      findFirst: vi.fn(
        async ({ where }: { where: Where }) =>
          versions.find((item) => matches(item as unknown as Record<string, unknown>, where)) ??
          null,
      ),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        versions.filter((item) => matches(item as unknown as Record<string, unknown>, where)),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          versions.filter((item) => matches(item as unknown as Record<string, unknown>, where))
            .length,
      ),
      create: vi.fn(async ({ data }: { data: Partial<FakeVersion> }) => {
        const row: FakeVersion = {
          id: nextId(),
          topicId: data.topicId ?? '',
          version: data.version ?? 1,
          title: data.title ?? '',
          abstract: data.abstract ?? '',
          category: data.category ?? null,
          researchDirection: data.researchDirection ?? null,
          objectives: data.objectives ?? null,
          requirements: data.requirements ?? null,
          expectedResults: data.expectedResults ?? null,
          changeNote: data.changeNote ?? null,
          operatorUserId: data.operatorUserId ?? '',
          status: data.status ?? 'DRAFT',
          submittedAt: data.submittedAt ?? null,
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        }

        versions.push(row)

        return row
      }),
      update: vi.fn(async ({ where, data }: { where: Where; data: Partial<FakeVersion> }) => {
        const version = versions.find((item) =>
          matches(item as unknown as Record<string, unknown>, where),
        )

        if (!version) throw new Error('topic version not found')
        Object.assign(version, data)

        return version
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<FakeVersion> }) => {
        let count = 0

        for (const version of versions) {
          if (!matches(version as unknown as Record<string, unknown>, where)) continue

          Object.assign(version, data)
          count += 1
        }

        return { count }
      }),
    },
    topicReview: {
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        reviews.filter((item) => matches(item as unknown as Record<string, unknown>, where)),
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          reviews.filter((item) => matches(item as unknown as Record<string, unknown>, where))
            .length,
      ),
      create: vi.fn(async ({ data }: { data: Partial<FakeReview> }) => {
        const row: FakeReview = {
          id: nextId(),
          topicVersionId: data.topicVersionId ?? '',
          reviewerUserId: data.reviewerUserId ?? '',
          decision: data.decision ?? 'APPROVED',
          comment: data.comment ?? null,
          reviewedAt: CREATED_AT,
        }

        reviews.push(row)

        return row
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    auditLog: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      create: vi.fn(async () => ({ id: nextId() })),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  }

  return prisma
}

describe('课题申报与审核 API (e2e)', () => {
  let app: INestApplication
  let currentUserId = 'teacher-a'

  beforeAll(async () => {
    const prisma = createFakePrisma()
    const audit = { record: vi.fn(async (_input: unknown) => ({ id: 'audit-e2e' })) }
    const scopeService = {
      resolve: vi.fn(async (userId: string, permissionCode: string) => {
        const role = rolesByUser.get(userId)

        if (role === 'SCHOOL_ADMIN') return { kind: 'ALL' }

        // 教师 REVIEW 是 ASSIGNED、学生 READ 是 SELF，均解析为 NONE
        if (permissionCode === PermissionCode.GRADUATION_TOPIC_REVIEW || role === 'STUDENT') {
          return { kind: 'NONE' }
        }

        return { kind: 'NONE' }
      }),
    }
    const permissionService = {
      findEffectiveAssignments: vi.fn(async (userId: string) => [
        { roleCode: rolesByUser.get(userId) ?? 'TEACHER' },
      ]),
      hasPermission: vi.fn(async () => true),
    }
    const accessTokenGuard = {
      canActivate(context: ExecutionContext) {
        const http = context.switchToHttp()
        const req = http.getRequest<AuthenticatedRequest>()

        req.user = { userId: currentUserId, sessionId: 'session-e2e' }

        return true
      },
    }
    const permissionsGuard = { canActivate: () => true }

    const moduleRef = await Test.createTestingModule({
      controllers: [TopicsController],
      providers: [
        TopicsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: OrganizationScopeService, useValue: scopeService },
        { provide: PermissionService, useValue: permissionService },
      ],
    })
      .overrideGuard(AccessTokenGuard)
      .useValue(accessTokenGuard)
      .overrideGuard(PermissionsGuard)
      .useValue(permissionsGuard)
      .compile()

    app = moduleRef.createNestApplication()
    configureGlobalEnhancers(app)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  function asUser(userId: string) {
    currentUserId = userId
  }

  it('教师创建→提交→管理员审核发布→学生只看到已发布版本', async () => {
    asUser('teacher-a')

    const created = await request(app.getHttpServer())
      .post('/topics')
      .send({
        batchId: BATCH_ID,
        code: 'T-E2E-001',
        title: 'E2E 已发布课题',
        abstract: '完整摘要',
      })
      .expect(201)

    expect(created.body.data).toMatchObject({ status: 'DRAFT', currentVersion: 1 })
    const topicId = created.body.data.id as string

    const submitted = await request(app.getHttpServer())
      .post(`/topics/${topicId}/submit-review`)
      .expect(200)

    expect(submitted.body.data.status).toBe('PENDING_REVIEW')

    asUser('admin')

    const reviewed = await request(app.getHttpServer())
      .post(`/topics/${topicId}/review`)
      .send({ decision: 'APPROVED', comment: '同意' })
      .expect(200)

    expect(reviewed.body.data.status).toBe('APPROVED')

    const published = await request(app.getHttpServer())
      .post(`/topics/${topicId}/publish`)
      .expect(200)

    expect(published.body.data).toMatchObject({ status: 'PUBLISHED', publishedVersion: 1 })

    asUser('student')

    const list = await request(app.getHttpServer()).get('/topics').expect(200)

    expect(list.body.data.list).toHaveLength(1)
    expect(list.body.data.list[0]).toMatchObject({
      id: topicId,
      code: 'T-E2E-001',
      title: 'E2E 已发布课题',
      publishedVersion: 1,
    })

    const detail = await request(app.getHttpServer()).get(`/topics/${topicId}`).expect(200)

    expect(detail.body.data.versions).toHaveLength(1)
    expect(detail.body.data.versions[0]).toMatchObject({
      version: 1,
      title: 'E2E 已发布课题',
      status: 'APPROVED',
    })
    expect(detail.body.data.reviews).toEqual([])
  })

  it('教师 A 不能修改教师 B 的课题，学生不能审核课题', async () => {
    asUser('teacher-a')

    const created = await request(app.getHttpServer())
      .post('/topics')
      .send({
        batchId: BATCH_ID,
        code: 'T-E2E-002',
        title: '教师B的课题',
        abstract: '完整摘要',
      })
      .expect(201)

    const topicId = created.body.data.id as string

    asUser('teacher-b')

    await request(app.getHttpServer())
      .patch(`/topics/${topicId}`)
      .send({ title: '越权修改', abstract: '越权摘要' })
      .expect(403)

    asUser('student')

    await request(app.getHttpServer())
      .post(`/topics/${topicId}/review`)
      .send({ decision: 'APPROVED', comment: '越权审核' })
      .expect(403)
  })
})
