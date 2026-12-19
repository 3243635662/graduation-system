import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { TopicStatus, TopicVersionStatus } from '../../../generated/prisma/client.js'
import type { PrismaService } from '../../prisma/prisma.service.js'
import type { AuditService } from '../audit/audit.service.js'
import type { OrganizationScope } from '../rbac/authorization/organization-scope.service.js'
import type { PermissionService } from '../rbac/authorization/permission.service.js'
import { TopicsService } from './topics.service.js'

interface FakeTopic {
  id: string
  batchId: string
  teacherProfileId: string
  code: string
  status: TopicStatus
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
  status: TopicVersionStatus
  submittedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface FakeReview {
  id: string
  topicVersionId: string
  reviewerUserId: string
  decision: 'APPROVED' | 'RETURNED'
  comment: string | null
  reviewedAt: Date
}

type Where = Record<string, unknown>

const allScope: OrganizationScope = { kind: 'ALL' }
const dept1Scope: OrganizationScope = { kind: 'SUBTREE', orgUnitIds: ['org-dept-1'] }
const dept2Scope: OrganizationScope = { kind: 'SUBTREE', orgUnitIds: ['org-dept-2'] }
const pageQuery = { page: 1, pageSize: 10 }

function matches(row: Record<string, unknown>, where: Where): boolean {
  for (const [key, expected] of Object.entries(where)) {
    if (expected === undefined) continue

    if (key === 'OR') {
      const options = expected as Where[]

      if (!options.some((option) => matches(row, option))) return false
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
        const list = actual as Record<string, unknown>[]

        if (!list.some((item) => matches(item, condition['some'] as Where))) return false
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

function createHarness(initialRoleCodes: string[] = ['TEACHER']) {
  const createdAt = new Date('2026-01-01T00:00:00.000Z')
  let sequence = 0
  const nextId = (prefix: string) => `${prefix}-${++sequence}`

  const topics: FakeTopic[] = []
  const versions: FakeVersion[] = []
  const reviews: FakeReview[] = []
  const batches = [
    {
      id: 'batch-1',
      code: 'B2026',
      name: '2026 届毕业设计',
      status: 'ACTIVE',
      deletedAt: null,
    },
  ]
  const teacherProfiles = [
    {
      id: 'teacher-1',
      userId: 'user-teacher',
      teacherNo: 'T001',
      teacherName: '王老师',
      orgUnitId: 'org-dept-1',
    },
    {
      id: 'teacher-2',
      userId: 'user-teacher-2',
      teacherNo: 'T002',
      teacherName: '李老师',
      orgUnitId: 'org-dept-2',
    },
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
      findFirst: vi.fn(async ({ where }: { where: Where }) => {
        return (
          batches.find((item) => matches(item as unknown as Record<string, unknown>, where)) ?? null
        )
      }),
    },
    teacherProfile: {
      findFirst: vi.fn(async ({ where }: { where: Where }) => {
        const nested = where['personnelProfile'] as Where | undefined
        const userId = nested?.['userId']
        const profile = teacherProfiles.find((item) => item.userId === userId)

        return profile ? { id: profile.id } : null
      }),
    },
    topic: {
      findUnique: vi.fn(async ({ where }: { where: Where }) => {
        const topic = topics.find((item) =>
          matches(item as unknown as Record<string, unknown>, where),
        )

        return topic ? decorate(topic) : null
      }),
      findMany: vi.fn(
        async ({ where, skip, take }: { where: Where; skip?: number; take?: number }) => {
          return topics
            .map((item) => decorate(item))
            .filter((item) => matches(item as unknown as Record<string, unknown>, where))
            .slice(skip ?? 0, (skip ?? 0) + (take ?? Number.MAX_SAFE_INTEGER))
        },
      ),
      count: vi.fn(
        async ({ where }: { where: Where }) =>
          topics
            .map((item) => decorate(item))
            .filter((item) => matches(item as unknown as Record<string, unknown>, where)).length,
      ),
      create: vi.fn(async ({ data }: { data: Partial<FakeTopic> }) => {
        const row: FakeTopic = {
          id: nextId('topic'),
          batchId: data.batchId ?? '',
          teacherProfileId: data.teacherProfileId ?? '',
          code: data.code ?? '',
          status: data.status ?? 'DRAFT',
          currentVersion: data.currentVersion ?? 1,
          publishedVersion: data.publishedVersion ?? null,
          submittedAt: data.submittedAt ?? null,
          publishedAt: data.publishedAt ?? null,
          closedAt: data.closedAt ?? null,
          createdAt,
          updatedAt: createdAt,
        }

        topics.push(row)

        return row
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<FakeTopic> }) => {
        let count = 0

        for (const topic of topics) {
          if (!matches(decorate(topic) as unknown as Record<string, unknown>, where)) continue

          Object.assign(topic, data, { updatedAt: createdAt })
          count += 1
        }

        return { count }
      }),
    },
    topicVersion: {
      create: vi.fn(async ({ data }: { data: Partial<FakeVersion> }) => {
        const row: FakeVersion = {
          id: nextId('version'),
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
          createdAt,
          updatedAt: createdAt,
        }

        versions.push(row)

        return row
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<FakeVersion> }) => {
        let count = 0

        for (const version of versions) {
          if (!matches(version as unknown as Record<string, unknown>, where)) continue

          Object.assign(version, data, { updatedAt: createdAt })
          count += 1
        }

        return { count }
      }),
    },
    topicReview: {
      create: vi.fn(async ({ data }: { data: Partial<FakeReview> }) => {
        const row: FakeReview = {
          id: nextId('review'),
          topicVersionId: data.topicVersionId ?? '',
          reviewerUserId: data.reviewerUserId ?? '',
          decision: data.decision ?? 'APPROVED',
          comment: data.comment ?? null,
          reviewedAt: createdAt,
        }

        reviews.push(row)

        return row
      }),
    },
  }

  let roleCodes = [...initialRoleCodes]
  const permissionService = {
    findEffectiveAssignments: vi.fn(async () => roleCodes.map((roleCode) => ({ roleCode }))),
  }
  const auditRecord = vi.fn(async (_input: unknown) => ({ id: 'audit-1' }))
  const service = new TopicsService(
    prisma as unknown as PrismaService,
    { record: auditRecord } as unknown as AuditService,
    permissionService as unknown as PermissionService,
  )

  return {
    service,
    prisma,
    auditRecord,
    topics,
    versions,
    reviews,
    setRoles: (codes: string[]) => {
      roleCodes = [...codes]
    },
  }
}

async function createDraft(
  service: TopicsService,
  code = 'T-001',
  title = '课题一',
): Promise<string> {
  const detail = await service.create(
    { batchId: 'batch-1', code, title, abstract: `${title}摘要` },
    'user-teacher',
  )

  return detail.id
}

describe('TopicsService 课题申报与审核', () => {
  let harness: ReturnType<typeof createHarness>

  beforeEach(() => {
    harness = createHarness()
  })

  it('创建课题时生成 Topic 与 V1 草稿，并写入审计', async () => {
    const detail = await harness.service.create(
      { batchId: 'batch-1', code: 'T-001', title: '课题一', abstract: '摘要一' },
      'user-teacher',
    )

    expect(detail.id).toBe('topic-1')
    expect(detail.status).toBe('DRAFT')
    expect(detail.currentVersion).toBe(1)
    expect(detail.publishedVersion).toBeNull()
    expect(detail.versions).toHaveLength(1)
    expect(detail.versions[0]?.title).toBe('课题一')
    expect(harness.auditRecord).toHaveBeenCalledTimes(1)
    expect(harness.auditRecord.mock.calls[0]?.[0]).toMatchObject({
      action: 'graduation.topic.create',
      targetId: 'topic-1',
    })
  })

  it('草稿编辑原地更新 V1，不产生新版本', async () => {
    await createDraft(harness.service)

    const detail = await harness.service.update(
      'topic-1',
      { title: '课题一修订', abstract: '修订摘要' },
      'user-teacher',
    )

    expect(detail.currentVersion).toBe(1)
    expect(harness.versions).toHaveLength(1)
    expect(harness.versions[0]?.title).toBe('课题一修订')
  })

  it('提交审核将 V1 与课题状态推进到待审核', async () => {
    await createDraft(harness.service)

    const detail = await harness.service.submitReview('topic-1', 'user-teacher')

    expect(detail.status).toBe('PENDING_REVIEW')
    expect(detail.versions[0]?.status).toBe('PENDING_REVIEW')
    expect(detail.versions[0]?.submittedAt).not.toBeNull()
  })

  it('重复提交待审核版本幂等，不新增版本与审计', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')

    const detail = await harness.service.submitReview('topic-1', 'user-teacher')
    const submits = harness.auditRecord.mock.calls.filter(
      (call) => (call[0] as { action?: string }).action === 'graduation.topic.submit_review',
    )

    expect(detail.status).toBe('PENDING_REVIEW')
    expect(harness.versions).toHaveLength(1)
    expect(submits).toHaveLength(1)
  })

  it('审核通过写入审核记录并推进课题状态', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')

    const detail = await harness.service.review(
      'topic-1',
      { decision: 'APPROVED', comment: '同意' },
      'admin-1',
      allScope,
    )

    expect(detail.status).toBe('APPROVED')
    expect(detail.versions[0]?.status).toBe('APPROVED')
    expect(detail.reviews).toHaveLength(1)
    expect(detail.reviews[0]).toMatchObject({ decision: 'APPROVED', version: 1 })
  })

  it('退回后再次修改生成 V3 草稿，退回版本原文保留', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')

    const returned = await harness.service.review(
      'topic-1',
      { decision: 'RETURNED', comment: '请补充目标' },
      'admin-1',
      allScope,
    )

    expect(returned.status).toBe('DRAFT')
    expect(returned.versions[0]?.status).toBe('RETURNED')
    expect(returned.versions[0]?.title).toBe('课题一')

    await harness.service.update(
      'topic-1',
      { title: '课题一 V3', abstract: '新摘要', changeNote: '按意见补充' },
      'user-teacher',
    )

    expect(harness.versions).toHaveLength(2)
    expect(harness.topics[0]?.currentVersion).toBe(2)
    expect(harness.versions[1]).toMatchObject({ version: 2, status: 'DRAFT', title: '课题一 V3' })
  })

  it('已发布课题修改生成新草稿；审核与发布前学生始终看到已发布版本', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')
    await harness.service.review(
      'topic-1',
      { decision: 'APPROVED', comment: '同意' },
      'admin-1',
      allScope,
    )
    const published = await harness.service.publish('topic-1', 'admin-1', allScope)

    expect(published.status).toBe('PUBLISHED')
    expect(published.publishedVersion).toBe(1)

    const auditCountAfterPublish = harness.auditRecord.mock.calls.length
    await harness.service.publish('topic-1', 'admin-1', allScope)
    expect(harness.auditRecord).toHaveBeenCalledTimes(auditCountAfterPublish)

    await harness.service.update(
      'topic-1',
      { title: '课题一 V2', abstract: 'V2 摘要' },
      'user-teacher',
    )

    expect(harness.topics[0]).toMatchObject({
      currentVersion: 2,
      publishedVersion: 1,
      status: 'DRAFT',
    })

    await harness.service.submitReview('topic-1', 'user-teacher')
    expect(harness.topics[0]?.status).toBe('PENDING_REVIEW')

    harness.setRoles(['STUDENT'])
    const studentBeforeApprove = await harness.service.findDetail('topic-1', 'user-student', {
      kind: 'NONE',
    })

    expect(studentBeforeApprove.title).toBe('课题一')
    expect(studentBeforeApprove.versions).toHaveLength(1)
    expect(studentBeforeApprove.versions[0]).toMatchObject({ version: 1, title: '课题一' })
    expect(studentBeforeApprove.reviews).toEqual([])

    await harness.service.review(
      'topic-1',
      { decision: 'APPROVED', comment: 'V2 同意' },
      'admin-1',
      allScope,
    )

    const studentAfterApprove = await harness.service.findDetail('topic-1', 'user-student', {
      kind: 'NONE',
    })

    expect(studentAfterApprove.versions[0]?.version).toBe(1)

    await harness.service.publish('topic-1', 'admin-1', allScope)

    const studentAfterPublish = await harness.service.findDetail('topic-1', 'user-student', {
      kind: 'NONE',
    })

    expect(studentAfterPublish.title).toBe('课题一 V2')
    expect(studentAfterPublish.versions).toHaveLength(1)
    expect(studentAfterPublish.versions[0]).toMatchObject({ version: 2, title: '课题一 V2' })
  })

  it('拒绝教师修改他人课题', async () => {
    await createDraft(harness.service)

    await expect(
      harness.service.update('topic-1', { title: '他人修改', abstract: '越权' }, 'user-teacher-2'),
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('拒绝管理员跨越组织范围审核课题', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')

    await expect(
      harness.service.review(
        'topic-1',
        { decision: 'APPROVED', comment: '越权审核' },
        'admin-1',
        dept2Scope,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException)

    expect(harness.reviews).toHaveLength(0)
    expect(harness.topics[0]?.status).toBe('PENDING_REVIEW')
  })

  it('范围内管理员可以审核课题', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')

    const detail = await harness.service.review(
      'topic-1',
      { decision: 'APPROVED', comment: '同意' },
      'admin-1',
      dept1Scope,
    )

    expect(detail.status).toBe('APPROVED')
  })

  it('学生列表只返回已发布且未关闭的课题，标题取已发布版本', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')
    await harness.service.review(
      'topic-1',
      { decision: 'APPROVED', comment: '同意' },
      'admin-1',
      allScope,
    )
    await harness.service.publish('topic-1', 'admin-1', allScope)
    await createDraft(harness.service, 'T-002', '未发布课题')

    harness.setRoles(['STUDENT'])
    const result = await harness.service.listPublished(pageQuery, 'user-student', { kind: 'NONE' })

    expect(result.total).toBe(1)
    expect(result.list).toHaveLength(1)
    expect(result.list[0]).toMatchObject({ code: 'T-001', title: '课题一' })
  })

  it('已发布课题不能撤回', async () => {
    await createDraft(harness.service)
    await harness.service.submitReview('topic-1', 'user-teacher')
    await harness.service.review(
      'topic-1',
      { decision: 'APPROVED', comment: '同意' },
      'admin-1',
      allScope,
    )
    await harness.service.publish('topic-1', 'admin-1', allScope)

    await expect(harness.service.withdraw('topic-1', 'user-teacher')).rejects.toBeInstanceOf(
      ConflictException,
    )
  })

  it('不存在的课题返回 404', async () => {
    await expect(
      harness.service.findDetail('missing', 'user-teacher', allScope),
    ).rejects.toBeInstanceOf(NotFoundException)
  })
})
