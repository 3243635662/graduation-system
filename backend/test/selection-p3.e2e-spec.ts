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
import { TeacherShortlistService } from '../src/modules/selection/teacher-shortlist.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 双向选择 P3：教师拟接收名单与自动保存（真实数据库）
 */
describe('双向选择 P3：教师拟接收名单（真实数据库）', () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
  const prisma = new PrismaService()
  const audit = new AuditService(prisma)
  const selectionService = new SelectionService(prisma, audit)
  const prefService = new StudentPreferenceService(prisma, audit)
  const shortlistService = new TeacherShortlistService(prisma, audit)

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
  const createdTeacherIds: string[] = []
  const createdStudentProfileIds: string[] = []
  const createdTopicIds: string[] = []
  const createdBatchIds: string[] = []

  let schoolAdminId: string
  let schoolScope: Awaited<ReturnType<OrganizationScopeService['resolve']>>
  let classId: string
  let departmentId: string
  let batchId: string
  let roundId: string
  let teacherAUserId: string
  let teacherAId: string
  let topicA1: string
  let topicA2: string
  let topicB1: string
  const studentUserIds: string[] = []
  const bsIds: string[] = []

  async function createUser(label: string, realName: string) {
    const user = await prisma.user.create({
      data: {
        email: `s1-p3-${label}-${suffix}@example.test`,
        passwordHash: 'not-a-real-hash',
        realName,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    createdUserIds.push(user.id)
    return user.id
  }

  async function createTeacher(label: string, deptId: string) {
    const uid = await createUser(`teacher-${label}`, `P3教师${label}`)
    const pp = await prisma.personnelProfile.create({
      data: {
        userId: uid,
        employeeNo: `P3E${label}-${suffix}`.slice(0, 32),
        primaryOrganizationUnitId: deptId,
      },
      select: { id: true },
    })
    createdPersonnelIds.push(pp.id)
    const tp = await prisma.teacherProfile.create({
      data: { personnelProfileId: pp.id, teacherNo: `P3T${label}-${suffix}`.slice(0, 32) },
      select: { id: true },
    })
    createdTeacherIds.push(tp.id)
    return { userId: uid, teacherProfileId: tp.id }
  }

  async function createPublishedTopic(code: string, teacherProfileId: string) {
    const topic = await prisma.topic.create({
      data: {
        batchId,
        teacherProfileId,
        code: `${code}-${suffix}`.slice(0, 64),
        status: 'PUBLISHED',
        currentVersion: 1,
        publishedVersion: 1,
        publishedAt: new Date(),
      },
      select: { id: true },
    })
    await prisma.topicVersion.create({
      data: {
        topicId: topic.id,
        version: 1,
        title: `P3课题${code}`,
        abstract: '摘要',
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
        name: `P3学院-${suffix}`,
        code: `T-P3-D-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
      },
      select: { id: true },
    })
    const major = await prisma.organizationUnit.create({
      data: {
        name: `P3专业-${suffix}`,
        code: `T-P3-M-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
      },
      select: { id: true },
    })
    const klass = await prisma.organizationUnit.create({
      data: {
        name: `P3班级-${suffix}`,
        code: `T-P3-C-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
      },
      select: { id: true },
    })
    createdOrgIds.push(department.id, major.id, klass.id)
    departmentId = department.id
    classId = klass.id

    schoolAdminId = await createUser('admin', 'P3管理员')
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: 'SCHOOL_ADMIN' },
      select: { id: true },
    })
    const ur = await prisma.userRole.create({
      data: {
        userId: schoolAdminId,
        roleId: role.id,
        scopeOrgUnitId: school.id,
        scopeKey: school.id,
        validFrom: new Date('2020-01-01T00:00:00.000Z'),
      },
      select: { id: true },
    })
    createdUserRoleIds.push(ur.id)
    schoolScope = await scopeService.resolve(schoolAdminId, PermissionCode.SELECTION_ROUND_MANAGE)

    const ta = await createTeacher('A', department.id)
    const tb = await createTeacher('B', department.id)
    teacherAUserId = ta.userId
    teacherAId = ta.teacherProfileId

    const batch = await prisma.graduationBatch.create({
      data: {
        code: `T-P3-B-${suffix}`,
        name: `P3批次-${suffix}`,
        academicYear: 2031,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    batchId = batch.id
    createdBatchIds.push(batchId)

    topicA1 = await createPublishedTopic('A1', teacherAId)
    topicA2 = await createPublishedTopic('A2', teacherAId)
    topicB1 = await createPublishedTopic('B1', tb.teacherProfileId)

    const participationItems: Array<{ batchStudentId: string; mode: 'BIDIRECTIONAL' }> = []
    for (let i = 1; i <= 3; i += 1) {
      const uid = await createUser(`stu-${i}`, `P3学生${i}`)
      studentUserIds.push(uid)
      const profile = await prisma.studentProfile.create({
        data: {
          userId: uid,
          studentNo: `P3S${i}-${suffix}`.slice(0, 32),
          name: `P3学生${i}`,
          classId,
        },
        select: { id: true },
      })
      createdStudentProfileIds.push(profile.id)
      const bs = await prisma.batchStudent.create({
        data: { batchId, studentProfileId: profile.id, status: 'ACTIVE' },
        select: { id: true },
      })
      bsIds.push(bs.id)
      participationItems.push({ batchStudentId: bs.id, mode: 'BIDIRECTIONAL' })
    }

    // 先开放学生志愿，提交后再推进到教师窗口
    const round = await selectionService.create(
      {
        batchId,
        preferenceStartAt: '2020-01-01T00:00:00.000Z',
        preferenceEndAt: '2099-01-10T00:00:00.000Z',
        teacherStartAt: '2099-01-11T00:00:00.000Z',
        teacherEndAt: '2099-01-20T00:00:00.000Z',
      },
      schoolAdminId,
      schoolScope,
    )
    roundId = round.id
    await selectionService.configureParticipations(
      roundId,
      { items: participationItems },
      schoolAdminId,
      schoolScope,
    )

    // 学生提交志愿：学生1/2 报 A1，学生3 只报 B1
    await prefService.submitMyPreference(
      {
        roundId,
        items: [
          { topicId: topicA1, priority: 1 },
          { topicId: topicA2, priority: 2 },
        ],
        riskAcknowledged: true,
      },
      studentUserIds[0]!,
    )
    await prefService.submitMyPreference(
      { roundId, items: [{ topicId: topicA1, priority: 1 }], riskAcknowledged: true },
      studentUserIds[1]!,
    )
    await prefService.submitMyPreference(
      { roundId, items: [{ topicId: topicB1, priority: 1 }], riskAcknowledged: true },
      studentUserIds[2]!,
    )

    // 推进到教师拟接收阶段
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: {
        preferenceEndAt: new Date('2020-01-10T00:00:00.000Z'),
        teacherStartAt: new Date('2020-01-11T00:00:00.000Z'),
      },
    })
  })

  afterAll(async () => {
    // 多测试文件并行时 InnoDB 范围锁偶发死锁，重试清理避免误报套件失败
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        await cleanupAll()
        return
      } catch (error) {
        if (attempt === 4) throw error
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt))
      }
    }
  })

  async function cleanupAll(): Promise<void> {
    const shortlists = await prisma.teacherShortlist.findMany({
      where: { roundId },
      select: { id: true },
    })
    const slIds = shortlists.map((s) => s.id)
    const prefs = await prisma.studentPreference.findMany({
      where: { roundId },
      select: { id: true },
    })
    const pIds = prefs.map((p) => p.id)

    await prisma.auditLog.deleteMany({ where: { scopeOrgUnitId: { in: createdOrgIds } } })
    await prisma.auditLog.deleteMany({
      where: { targetId: { in: [...slIds, ...pIds, roundId] } },
    })
    await prisma.teacherShortlistItem.deleteMany({ where: { roundId } })
    await prisma.teacherShortlist.deleteMany({ where: { roundId } })
    await prisma.studentPreferenceHistory.deleteMany({ where: { roundId } })
    await prisma.studentPreferenceItem.deleteMany({ where: { roundId } })
    await prisma.studentPreference.deleteMany({ where: { roundId } })
    await prisma.selectionParticipation.deleteMany({ where: { roundId } })
    await prisma.selectionRound.deleteMany({ where: { id: roundId } })
    await prisma.topicVersion.deleteMany({ where: { topicId: { in: createdTopicIds } } })
    await prisma.topic.deleteMany({ where: { id: { in: createdTopicIds } } })
    await prisma.supervisionAssignment.deleteMany({ where: { batchId } })
    await prisma.batchStudent.deleteMany({ where: { batchId } })
    await prisma.graduationBatch.deleteMany({ where: { id: { in: createdBatchIds } } })
    await prisma.studentProfile.deleteMany({ where: { id: { in: createdStudentProfileIds } } })
    await prisma.teacherProfile.deleteMany({ where: { id: { in: createdTeacherIds } } })
    await prisma.personnelProfile.deleteMany({ where: { id: { in: createdPersonnelIds } } })
    await prisma.userRole.deleteMany({ where: { id: { in: createdUserRoleIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    for (const orgId of createdOrgIds.toReversed()) {
      await prisma.organizationUnit.delete({ where: { id: orgId } }).catch((error: unknown) => {
        console.warn(`[cleanup] 测试组织删除失败 (${orgId})，可能残留脏数据:`, error)
      })
    }
    await prisma.$disconnect()
  }

  it('教师仅看到本人课题申请，且不能修改他人课题名单', async () => {
    const overview = await shortlistService.listMyApplications(batchId, teacherAUserId)
    expect(overview.stageOpen).toBe(true)
    expect(overview.isLocked).toBe(false)
    expect(overview.topics.map((t) => t.topicId).sort()).toEqual([topicA1, topicA2].sort())
    expect(overview.topics[0]!.applicants.length).toBe(2)
    expect(overview.topics.every((t) => t.shortlist === null)).toBe(true)

    await expect(
      shortlistService.saveShortlist(
        topicB1,
        { roundId, rankItems: [{ batchStudentId: bsIds[0]!, rank: 1 }] },
        teacherAUserId,
      ),
    ).rejects.toThrow('只能维护本人课题')
  })

  it('未开放教师阶段时不展示申请明细且拒绝保存', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString()
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: { teacherStartAt: new Date(future) },
    })

    const overview = await shortlistService.listMyApplications(batchId, teacherAUserId)
    expect(overview.stageOpen).toBe(false)
    expect(overview.topics.every((t) => t.applicants.length === 0)).toBe(true)

    await expect(
      shortlistService.saveShortlist(topicA1, { roundId, rankItems: [] }, teacherAUserId),
    ).rejects.toThrow('尚未开始')

    await prisma.selectionRound.update({
      where: { id: roundId },
      data: { teacherStartAt: new Date('2020-01-11T00:00:00.000Z') },
    })
  })

  it('保存排序、空名单持久化区分未操作、CAS 版本控制与幂等', async () => {
    // 保存 A1：学生2 rank 1，学生1 rank 2
    const saved = await shortlistService.saveShortlist(
      topicA1,
      {
        roundId,
        rankItems: [
          { batchStudentId: bsIds[1]!, rank: 1 },
          { batchStudentId: bsIds[0]!, rank: 2 },
        ],
      },
      teacherAUserId,
    )
    expect(saved.revision).toBe(1)
    expect(saved.items.map((i) => i.batchStudentId)).toEqual([bsIds[1], bsIds[0]])

    // 幂等：相同内容不递增版本
    const idempotent = await shortlistService.saveShortlist(
      topicA1,
      {
        roundId,
        rankItems: [
          { batchStudentId: bsIds[1]!, rank: 1 },
          { batchStudentId: bsIds[0]!, rank: 2 },
        ],
        expectedRevision: 1,
      },
      teacherAUserId,
    )
    expect(idempotent.revision).toBe(1)

    // A2 保存空名单：主体存在、明细为空；未操作的课题仍无主体
    const emptySaved = await shortlistService.saveShortlist(
      topicA2,
      { roundId, rankItems: [], expectedRevision: 0 },
      teacherAUserId,
    )
    expect(emptySaved.revision).toBe(1)
    expect(emptySaved.items).toHaveLength(0)

    const overview = await shortlistService.listMyApplications(batchId, teacherAUserId)
    const a1View = overview.topics.find((t) => t.topicId === topicA1)!
    const a2View = overview.topics.find((t) => t.topicId === topicA2)!
    expect(a2View.shortlist).not.toBeNull()
    expect(a2View.shortlist!.items).toHaveLength(0)
    expect(a1View.shortlist!.revision).toBe(1)

    // 陈旧 revision 冲突
    await expect(
      shortlistService.saveShortlist(
        topicA1,
        { roundId, rankItems: [{ batchStudentId: bsIds[0]!, rank: 1 }], expectedRevision: 0 },
        teacherAUserId,
      ),
    ).rejects.toThrow('已被其他自动保存更新')

    // 未申请学生不能加入名单
    await expect(
      shortlistService.saveShortlist(
        topicA2,
        { roundId, rankItems: [{ batchStudentId: bsIds[2]!, rank: 1 }] },
        teacherAUserId,
      ),
    ).rejects.toThrow('未填报该课题')

    // 非教师用户拒绝操作
    await expect(
      shortlistService.saveShortlist(topicA1, { roundId, rankItems: [] }, studentUserIds[0]!),
    ).rejects.toThrow('不是有效在职教师')
  })

  it('并发自动保存同一课题时串行化且版本唯一递增', async () => {
    const results = await Promise.allSettled([
      shortlistService.saveShortlist(
        topicA2,
        { roundId, rankItems: [{ batchStudentId: bsIds[0]!, rank: 1 }], expectedRevision: 1 },
        teacherAUserId,
      ),
      shortlistService.saveShortlist(
        topicA2,
        { roundId, rankItems: [{ batchStudentId: bsIds[1]!, rank: 1 }], expectedRevision: 1 },
        teacherAUserId,
      ),
    ])

    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)

    const finalHeader = await prisma.teacherShortlist.findFirstOrThrow({
      where: { roundId, topicId: topicA2 },
      include: { items: true },
    })
    expect(finalHeader.revision).toBe(2)
    expect(finalHeader.items).toHaveLength(1)
  })

  it('教师截止后自动锁定并保留最后保存名单，禁止修改', async () => {
    const lastSaved = await prisma.teacherShortlist.findFirstOrThrow({
      where: { roundId, topicId: topicA1 },
      include: { items: true },
    })

    await prisma.selectionRound.update({
      where: { id: roundId },
      data: { teacherEndAt: new Date(Date.now() - 60_000) },
    })

    const overview = await shortlistService.listMyApplications(batchId, teacherAUserId)
    expect(overview.isLocked).toBe(true)

    await expect(
      shortlistService.saveShortlist(topicA1, { roundId, rankItems: [] }, teacherAUserId),
    ).rejects.toThrow('已截止锁定')

    const after = await prisma.teacherShortlist.findFirstOrThrow({
      where: { id: lastSaved.id },
      include: { items: true },
    })
    expect(after.items.length).toBe(lastSaved.items.length)
    expect(after.revision).toBe(lastSaved.revision)

    // 审计记录完整（教师归属组织为 scopeOrgUnitId）
    const audits = await prisma.auditLog.findMany({
      where: { action: 'selection.shortlist.autosave', targetId: lastSaved.id },
    })
    expect(audits.length).toBeGreaterThan(0)
    expect(audits[0]!.scopeOrgUnitId).toBe(departmentId)
  })
})
