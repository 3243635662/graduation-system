import './fixtures/ensure-test-database.js'
import 'dotenv/config'
import { randomUUID } from 'node:crypto'

import { PermissionCode } from '@graduation/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AuditService } from '../src/modules/audit/audit.service.js'
import { CoordinatorEligibilityService } from '../src/modules/profiles/coordinator-eligibility.service.js'
import { OrganizationScopeService } from '../src/modules/rbac/authorization/organization-scope.service.js'
import { PermissionService } from '../src/modules/rbac/authorization/permission.service.js'
import { OrganizationDisableCheckService } from '../src/modules/rbac/organizations/organization-disable-check.service.js'
import { OrganizationService } from '../src/modules/rbac/organizations/organization.service.js'
import { SelectionService } from '../src/modules/selection/selection.service.js'
import { StudentPreferenceService } from '../src/modules/selection/student-preference.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 双向选择 P2：学生志愿填报与风险知情确认（真实数据库）
 */
describe('双向选择 P2：学生志愿填报与风险知情确认（真实数据库）', () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
  const prisma = new PrismaService()
  const audit = new AuditService(prisma)
  const selectionService = new SelectionService(prisma, audit)
  const prefService = new StudentPreferenceService(prisma, audit)

  const organizationService = new OrganizationService(
    prisma,
    new OrganizationDisableCheckService(prisma),
    audit,
  )
  const permissionService = new PermissionService(
    prisma,
    new CoordinatorEligibilityService(prisma, organizationService),
  )
  const scopeService = new OrganizationScopeService(permissionService, organizationService)

  const createdOrgIds: string[] = []
  const createdUserIds: string[] = []
  const createdUserRoleIds: string[] = []
  const createdPersonnelIds: string[] = []
  const createdStudentProfileIds: string[] = []
  const createdTeacherIds: string[] = []
  const createdTopicIds: string[] = []
  const createdBatchIds: string[] = []

  let schoolAdminId: string
  let schoolScope: Awaited<ReturnType<OrganizationScopeService['resolve']>>
  let classId: string
  let batchId: string
  let otherBatchId: string
  let roundId: string
  const studentUserIds: string[] = []
  const publishedTopicIds: string[] = []
  let draftTopicId: string
  let otherBatchTopicId: string

  function times() {
    return {
      preferenceStartAt: '2031-01-01T00:00:00.000Z',
      preferenceEndAt: '2099-01-10T00:00:00.000Z',
      teacherStartAt: '2099-01-11T00:00:00.000Z',
      teacherEndAt: '2099-01-20T00:00:00.000Z',
    }
  }

  async function createUser(label: string, realName: string) {
    const user = await prisma.user.create({
      data: {
        email: `s1-p2-${label}-${suffix}@example.test`,
        passwordHash: 'not-a-real-hash',
        realName,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    createdUserIds.push(user.id)
    return user.id
  }

  async function createTopic(
    batch: string,
    code: string,
    status: 'PUBLISHED' | 'DRAFT',
    teacherId: string,
  ) {
    const topic = await prisma.topic.create({
      data: {
        batchId: batch,
        teacherProfileId: teacherId,
        code: `${code}-${suffix}`.slice(0, 64),
        status,
        currentVersion: 1,
        publishedVersion: status === 'PUBLISHED' ? 1 : null,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
      },
    })
    await prisma.topicVersion.create({
      data: {
        topicId: topic.id,
        version: 1,
        title: `课题标题${code}`,
        abstract: '摘要内容',
        operatorUserId: schoolAdminId,
        status: 'APPROVED',
      },
    })
    createdTopicIds.push(topic.id)
    return topic.id
  }

  beforeAll(async () => {
    await prisma.$connect()

    const school = await prisma.organizationUnit.findFirstOrThrow({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })
    const department = await prisma.organizationUnit.create({
      data: {
        name: `P2测试学院-${suffix}`,
        code: `T-P2-D-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
      },
      select: { id: true },
    })
    const major = await prisma.organizationUnit.create({
      data: {
        name: `P2测试专业-${suffix}`,
        code: `T-P2-M-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
      },
      select: { id: true },
    })
    const klass = await prisma.organizationUnit.create({
      data: {
        name: `P2测试班级-${suffix}`,
        code: `T-P2-C-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
      },
      select: { id: true },
    })
    createdOrgIds.push(department.id, major.id, klass.id)
    classId = klass.id

    schoolAdminId = await createUser('admin', 'P2管理员')
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: 'SCHOOL_ADMIN' },
      select: { id: true },
    })
    const assignment = await prisma.userRole.create({
      data: {
        userId: schoolAdminId,
        roleId: role.id,
        scopeOrgUnitId: school.id,
        scopeKey: school.id,
        validFrom: new Date('2020-01-01T00:00:00.000Z'),
      },
      select: { id: true },
    })
    createdUserRoleIds.push(assignment.id)
    schoolScope = await scopeService.resolve(schoolAdminId, PermissionCode.SELECTION_ROUND_MANAGE)

    const teacherUserId = await createUser('teacher', 'P2教师')
    const personnel = await prisma.personnelProfile.create({
      data: {
        userId: teacherUserId,
        employeeNo: `T-P2-E-${suffix}`,
        primaryOrganizationUnitId: department.id,
      },
      select: { id: true },
    })
    createdPersonnelIds.push(personnel.id)
    const teacher = await prisma.teacherProfile.create({
      data: {
        personnelProfileId: personnel.id,
        teacherNo: `T-P2-T-${suffix}`,
      },
      select: { id: true },
    })
    createdTeacherIds.push(teacher.id)

    const batch = await prisma.graduationBatch.create({
      data: {
        code: `T-P2-B1-${suffix}`,
        name: `P2批次一-${suffix}`,
        academicYear: 2031,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    const otherBatch = await prisma.graduationBatch.create({
      data: {
        code: `T-P2-B2-${suffix}`,
        name: `P2批次二-${suffix}`,
        academicYear: 2031,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    batchId = batch.id
    otherBatchId = otherBatch.id
    createdBatchIds.push(batchId, otherBatchId)

    // 前 3 名学生参加双向选择，第 4 名为线上自主选题
    const modes = ['BIDIRECTIONAL', 'BIDIRECTIONAL', 'BIDIRECTIONAL', 'SELF_SELECTION'] as const
    const items: Array<{ batchStudentId: string; mode: (typeof modes)[number] }> = []

    for (let i = 1; i <= 4; i += 1) {
      const uid = await createUser(`stu-${i}`, `P2学生${i}`)
      studentUserIds.push(uid)
      const profile = await prisma.studentProfile.create({
        data: {
          userId: uid,
          studentNo: `P2S${i}-${suffix}`.slice(0, 32),
          name: `P2学生${i}`,
          classId,
        },
        select: { id: true },
      })
      createdStudentProfileIds.push(profile.id)
      const bs = await prisma.batchStudent.create({
        data: { batchId, studentProfileId: profile.id, status: 'ACTIVE' },
        select: { id: true },
      })
      items.push({ batchStudentId: bs.id, mode: modes[i - 1] })
    }

    for (let i = 1; i <= 4; i += 1) {
      publishedTopicIds.push(await createTopic(batchId, `PUB${i}`, 'PUBLISHED', teacher.id))
    }
    draftTopicId = await createTopic(batchId, 'DRAFT', 'DRAFT', teacher.id)
    otherBatchTopicId = await createTopic(otherBatchId, 'OTHER', 'PUBLISHED', teacher.id)

    const round = await selectionService.create({ batchId, ...times() }, schoolAdminId, schoolScope)
    roundId = round.id
    await selectionService.configureParticipations(roundId, { items }, schoolAdminId, schoolScope)
  })

  afterAll(async () => {
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { action: { startsWith: 'selection.preference.' } },
          { action: { startsWith: 'selection.participation.' } },
          { action: { startsWith: 'selection.round.' } },
        ],
        targetId: { in: await collectAuditTargets() },
      },
    })
    await prisma.studentPreferenceHistory.deleteMany({ where: { roundId } })
    await prisma.studentPreferenceItem.deleteMany({ where: { roundId } })
    await prisma.studentPreference.deleteMany({ where: { roundId } })
    await prisma.selectionParticipation.deleteMany({ where: { roundId } })
    await prisma.selectionRound.deleteMany({ where: { id: roundId } })
    await prisma.topicVersion.deleteMany({ where: { topicId: { in: createdTopicIds } } })
    await prisma.topic.deleteMany({ where: { id: { in: createdTopicIds } } })
    await prisma.batchStudent.deleteMany({ where: { batchId: { in: createdBatchIds } } })
    await prisma.graduationBatch.deleteMany({ where: { id: { in: createdBatchIds } } })
    await prisma.studentProfile.deleteMany({ where: { id: { in: createdStudentProfileIds } } })
    await prisma.teacherProfile.deleteMany({ where: { id: { in: createdTeacherIds } } })
    await prisma.personnelProfile.deleteMany({ where: { id: { in: createdPersonnelIds } } })
    await prisma.userRole.deleteMany({ where: { id: { in: createdUserRoleIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })

    for (const orgId of [...createdOrgIds].reverse()) {
      await prisma.organizationUnit.delete({ where: { id: orgId } })
    }

    await prisma.$disconnect()
  })

  async function collectAuditTargets(): Promise<string[]> {
    const prefs = await prisma.studentPreference.findMany({
      where: { roundId },
      select: { id: true },
    })
    const hist = await prisma.studentPreferenceHistory.findMany({
      where: { roundId },
      select: { preferenceId: true },
    })
    return [
      ...new Set([
        roundId,
        ...createdBatchIds,
        ...prefs.map((p) => p.id),
        ...hist.map((h) => h.preferenceId),
      ]),
    ]
  }

  it('0 个志愿不能提交；少于 3 个未确认风险拒绝；确认后提交成功并写审计', async () => {
    const actor = studentUserIds[0]!

    await expect(
      prefService.submitMyPreference({ roundId, items: [], riskAcknowledged: true }, actor),
    ).rejects.toThrow('至少填报 1 个志愿')

    await expect(
      prefService.submitMyPreference(
        {
          roundId,
          items: [{ topicId: publishedTopicIds[0]!, priority: 1 }],
          riskAcknowledged: false,
        },
        actor,
      ),
    ).rejects.toThrow('风险知情确认')

    const overview = await prefService.submitMyPreference(
      { roundId, items: [{ topicId: publishedTopicIds[0]!, priority: 1 }], riskAcknowledged: true },
      actor,
    )
    expect(overview.preference?.preferenceCount).toBe(1)
    expect(overview.preference?.riskAcknowledgedAt).not.toBeNull()
    expect(overview.preference?.version).toBe(1)

    const logs = await prisma.auditLog.findMany({
      where: { action: 'selection.preference.submit', targetId: overview.preference!.id },
    })
    expect(logs).toHaveLength(1)
    expect(logs[0]!.scopeOrgUnitId).toBe(classId)
  })

  it('重复课题、跳号优先级、草稿课题与其他批次课题均拒绝', async () => {
    const actor = studentUserIds[1]!

    await expect(
      prefService.submitMyPreference(
        {
          roundId,
          items: [
            { topicId: publishedTopicIds[0]!, priority: 1 },
            { topicId: publishedTopicIds[0]!, priority: 2 },
          ],
          riskAcknowledged: true,
        },
        actor,
      ),
    ).rejects.toThrow('重复')

    await expect(
      prefService.submitMyPreference(
        {
          roundId,
          items: [{ topicId: publishedTopicIds[0]!, priority: 2 }],
          riskAcknowledged: true,
        },
        actor,
      ),
    ).rejects.toThrow('连续排列')

    await expect(
      prefService.submitMyPreference(
        { roundId, items: [{ topicId: draftTopicId, priority: 1 }], riskAcknowledged: true },
        actor,
      ),
    ).rejects.toThrow('不可填报')

    await expect(
      prefService.submitMyPreference(
        { roundId, items: [{ topicId: otherBatchTopicId, priority: 1 }], riskAcknowledged: true },
        actor,
      ),
    ).rejects.toThrow('不可填报')
  })

  it('3 个志愿调整顺序递增版本、幂等重提不递增；撤回后清空可重提', async () => {
    const actor = studentUserIds[2]!

    const first = await prefService.submitMyPreference(
      {
        roundId,
        items: [
          { topicId: publishedTopicIds[0]!, priority: 1 },
          { topicId: publishedTopicIds[1]!, priority: 2 },
          { topicId: publishedTopicIds[2]!, priority: 3 },
        ],
        riskAcknowledged: false,
      },
      actor,
    )
    expect(first.preference?.version).toBe(1)
    expect(first.preference?.riskAcknowledgedAt).toBeNull()

    // 相同内容重复提交幂等，版本不变
    const same = await prefService.submitMyPreference(
      {
        roundId,
        items: [
          { topicId: publishedTopicIds[0]!, priority: 1 },
          { topicId: publishedTopicIds[1]!, priority: 2 },
          { topicId: publishedTopicIds[2]!, priority: 3 },
        ],
        riskAcknowledged: false,
      },
      actor,
    )
    expect(same.preference?.version).toBe(1)

    const adjusted = await prefService.submitMyPreference(
      {
        roundId,
        items: [
          { topicId: publishedTopicIds[2]!, priority: 1 },
          { topicId: publishedTopicIds[0]!, priority: 2 },
        ],
        riskAcknowledged: true,
      },
      actor,
    )
    expect(adjusted.preference?.version).toBe(2)
    expect(adjusted.preference?.preferenceCount).toBe(2)

    const withdrawn = await prefService.withdrawMyPreference(roundId, actor)
    expect(withdrawn.preference?.status).toBe('WITHDRAWN')
    expect(withdrawn.preference?.items).toHaveLength(0)
    expect(withdrawn.history.some((h) => h.eventType === 'WITHDRAW')).toBe(true)

    const resubmitted = await prefService.submitMyPreference(
      { roundId, items: [{ topicId: publishedTopicIds[3]!, priority: 1 }], riskAcknowledged: true },
      actor,
    )
    expect(resubmitted.preference?.status).toBe('SUBMITTED')
    expect(resubmitted.preference?.version).toBe(3)
  })

  it('自主选题参与学生与未参与学生均不能提交双选志愿', async () => {
    await expect(
      prefService.submitMyPreference(
        {
          roundId,
          items: [{ topicId: publishedTopicIds[0]!, priority: 1 }],
          riskAcknowledged: true,
        },
        studentUserIds[3]!,
      ),
    ).rejects.toThrow('未参与本轮双向选择')

    const outsider = await createUser('outsider', '未参与学生')
    const profile = await prisma.studentProfile.create({
      data: {
        userId: outsider,
        studentNo: `P2OUT-${suffix}`.slice(0, 32),
        name: '未参与学生',
        classId,
      },
      select: { id: true },
    })
    createdStudentProfileIds.push(profile.id)
    await prisma.batchStudent.create({
      data: { batchId, studentProfileId: profile.id, status: 'ACTIVE' },
    })

    await expect(
      prefService.submitMyPreference(
        {
          roundId,
          items: [{ topicId: publishedTopicIds[0]!, priority: 1 }],
          riskAcknowledged: true,
        },
        outsider,
      ),
    ).rejects.toThrow('未参与本轮双向选择')
  })

  it('截止后自动锁定；管理员特殊解锁须原因，解锁后可重提且审计完整', async () => {
    const actor = studentUserIds[0]!
    const now = Date.now()
    const prefEnd = new Date(now - 60_000).toISOString()
    const teacherStart = new Date(now + 3_600_000).toISOString()

    await prisma.selectionRound.update({
      where: { id: roundId },
      data: { preferenceEndAt: new Date(prefEnd), teacherStartAt: new Date(teacherStart) },
    })

    // 惰性锁定触发
    const overview = await prefService.getMyOverview(batchId, actor)
    expect(overview.preference?.status).toBe('LOCKED')
    expect(overview.isLocked).toBe(true)

    await expect(
      prefService.submitMyPreference(
        {
          roundId,
          items: [{ topicId: publishedTopicIds[1]!, priority: 1 }],
          riskAcknowledged: true,
        },
        actor,
      ),
    ).rejects.toThrow('已截止锁定')

    const pref = overview.preference!
    const unlockScope = await scopeService.resolve(
      schoolAdminId,
      PermissionCode.SELECTION_PREFERENCE_UNLOCK,
    )

    await expect(
      prefService.unlockPreference(pref.id, '', schoolAdminId, unlockScope),
    ).rejects.toThrow('解锁原因不能为空')

    await prefService.unlockPreference(
      pref.id,
      '特殊解锁：学生转专业补报',
      schoolAdminId,
      unlockScope,
    )

    const afterUnlock = await prefService.getMyOverview(batchId, actor)
    expect(afterUnlock.preference?.unlockedAt).not.toBeNull()
    expect(afterUnlock.isLocked).toBe(false)

    const resubmitted = await prefService.submitMyPreference(
      {
        roundId,
        items: [
          { topicId: publishedTopicIds[1]!, priority: 1 },
          { topicId: publishedTopicIds[0]!, priority: 2 },
          { topicId: publishedTopicIds[2]!, priority: 3 },
        ],
        riskAcknowledged: false,
      },
      actor,
    )
    expect(resubmitted.preference?.preferenceCount).toBe(3)
    expect(resubmitted.preference?.version).toBe(2)

    const unlockLog = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'selection.preference.unlock', targetId: pref.id },
    })
    expect(unlockLog.reason).toBe('特殊解锁：学生转专业补报')
    expect(unlockLog.scopeOrgUnitId).toBe(classId)

    // 恢复窗口以便不影响其他测试数据
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: times(),
    })
  })
})
