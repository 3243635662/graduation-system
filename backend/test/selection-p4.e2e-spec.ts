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
import { SelectionMatchService } from '../src/modules/selection/selection-match.service.js'
import { SelectionService } from '../src/modules/selection/selection.service.js'
import { StudentPreferenceService } from '../src/modules/selection/student-preference.service.js'
import { TeacherShortlistService } from '../src/modules/selection/teacher-shortlist.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 双向选择 P4：稳定匹配建议与快照（真实数据库）
 */
describe('双向选择 P4：稳定匹配建议（真实数据库）', () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
  const prisma = new PrismaService()
  const audit = new AuditService(prisma)
  const selectionService = new SelectionService(prisma, audit)
  const prefService = new StudentPreferenceService(prisma, audit)
  const shortlistService = new TeacherShortlistService(prisma, audit)
  const matchService = new SelectionMatchService(prisma, audit)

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

  const originalMax = process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER']
  const createdOrgIds: string[] = []
  const createdUserIds: string[] = []
  const createdUserRoleIds: string[] = []
  const createdPersonnelIds: string[] = []
  const createdTeacherIds: string[] = []
  const createdStudentProfileIds: string[] = []
  const createdTopicIds: string[] = []

  let schoolAdminId: string
  let schoolScope: Awaited<ReturnType<OrganizationScopeService['resolve']>>
  let batchId: string
  let roundId: string
  let classId: string
  let topicA: string
  let topicB: string
  let topicD: string
  let topicE: string
  const studentUserIds: string[] = []
  const bsIds: string[] = []
  let teacherT1UserId: string
  let teacherT2UserId: string

  async function createUser(label: string, realName: string) {
    const user = await prisma.user.create({
      data: {
        email: `s1-p4-${label}-${suffix}@example.test`,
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
    const uid = await createUser(`teacher-${label}`, `P4教师${label}`)
    const pp = await prisma.personnelProfile.create({
      data: {
        userId: uid,
        employeeNo: `P4E${label}-${suffix}`.slice(0, 32),
        primaryOrganizationUnitId: deptId,
      },
      select: { id: true },
    })
    createdPersonnelIds.push(pp.id)
    const tp = await prisma.teacherProfile.create({
      data: { personnelProfileId: pp.id, teacherNo: `P4T${label}-${suffix}`.slice(0, 32) },
      select: { id: true },
    })
    createdTeacherIds.push(tp.id)
    return { userId: uid, teacherProfileId: tp.id }
  }

  async function createTopic(code: string, teacherProfileId: string) {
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
        title: `P4课题${code}`,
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
    process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'] = '2'

    const school = await prisma.organizationUnit.findFirstOrThrow({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })
    const department = await prisma.organizationUnit.create({
      data: {
        name: `P4学院-${suffix}`,
        code: `T-P4-D-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
      },
      select: { id: true },
    })
    const major = await prisma.organizationUnit.create({
      data: {
        name: `P4专业-${suffix}`,
        code: `T-P4-M-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
      },
      select: { id: true },
    })
    const klass = await prisma.organizationUnit.create({
      data: {
        name: `P4班级-${suffix}`,
        code: `T-P4-C-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
      },
      select: { id: true },
    })
    createdOrgIds.push(department.id, major.id, klass.id)
    classId = klass.id

    schoolAdminId = await createUser('admin', 'P4管理员')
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

    // T1 拥有 A、B 两课题；T2 拥有 D、E 两课题（测试教师总容量上限与 D1 课题优先级）
    const t1 = await createTeacher('1', department.id)
    const t2 = await createTeacher('2', department.id)
    teacherT1UserId = t1.userId
    teacherT2UserId = t2.userId

    const batch = await prisma.graduationBatch.create({
      data: {
        code: `T-P4-B-${suffix}`,
        name: `P4批次-${suffix}`,
        academicYear: 2031,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    batchId = batch.id
    topicA = await createTopic('A', t1.teacherProfileId)
    topicB = await createTopic('B', t1.teacherProfileId)
    topicD = await createTopic('D', t2.teacherProfileId)
    topicE = await createTopic('E', t2.teacherProfileId)

    // T2 预占 1 个手工指导名额：上限为 2 时剩余容量为 1
    const extraUserId = await createUser('extra-stu', 'P4手工指导占用学生')
    const extraProfile = await prisma.studentProfile.create({
      data: {
        userId: extraUserId,
        studentNo: `P4EX-${suffix}`.slice(0, 32),
        name: 'P4占用学生',
        classId,
      },
      select: { id: true },
    })
    createdStudentProfileIds.push(extraProfile.id)
    await prisma.batchStudent.create({
      data: { batchId, studentProfileId: extraProfile.id, status: 'ACTIVE' },
      select: { id: true },
    })
    await prisma.supervisionAssignment.create({
      data: {
        studentProfileId: extraProfile.id,
        teacherProfileId: t2.teacherProfileId,
        batchId,
        isPrimary: true,
        source: 'MANUAL',
        assignedById: schoolAdminId,
      },
    })

    const parts: Array<{ batchStudentId: string; mode: 'BIDIRECTIONAL' }> = []
    // S1(报B,A), S2(报A), S3(报A), S4(报B未入短名单), S5(报D), S6(报E)
    for (let i = 1; i <= 6; i += 1) {
      const uid = await createUser(`stu-${i}`, `P4学生${i}`)
      studentUserIds.push(uid)
      const profile = await prisma.studentProfile.create({
        data: {
          userId: uid,
          studentNo: `P4S${i}-${suffix}`.slice(0, 32),
          name: `P4学生${i}`,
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
      parts.push({ batchStudentId: bs.id, mode: 'BIDIRECTIONAL' })
    }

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
      { items: parts },
      schoolAdminId,
      schoolScope,
    )

    const submit = (idx: number, prefs: string[]) =>
      prefService.submitMyPreference(
        {
          roundId,
          items: prefs.map((topicId, i) => ({ topicId, priority: i + 1 })),
          riskAcknowledged: prefs.length < 3,
        },
        studentUserIds[idx]!,
      )
    await submit(0, [topicB, topicA])
    await submit(1, [topicA])
    await submit(2, [topicA])
    await submit(3, [topicB])
    await submit(4, [topicD])
    await submit(5, [topicE])

    // 推进到教师拟接收窗口
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: {
        preferenceEndAt: new Date('2020-01-10T00:00:00.000Z'),
        teacherStartAt: new Date('2020-01-11T00:00:00.000Z'),
      },
    })

    // 教师短名单：A=[S2(rank1), S3(rank2)? 让 S3 rank 1 赢 S2 rank 2]
    await shortlistService.saveShortlist(
      topicA,
      {
        roundId,
        rankItems: [
          { batchStudentId: bsIds[2]!, rank: 1 }, // S3
          { batchStudentId: bsIds[1]!, rank: 2 }, // S2
          { batchStudentId: bsIds[0]!, rank: 3 }, // S1
        ],
      },
      teacherT1UserId,
    )
    await shortlistService.saveShortlist(
      topicB,
      { roundId, rankItems: [{ batchStudentId: bsIds[0]!, rank: 1 }] },
      teacherT1UserId,
    )
    await shortlistService.saveShortlist(
      topicD,
      { roundId, rankItems: [{ batchStudentId: bsIds[4]!, rank: 1 }] },
      teacherT2UserId,
    )
    await shortlistService.saveShortlist(
      topicE,
      { roundId, rankItems: [{ batchStudentId: bsIds[5]!, rank: 1 }] },
      teacherT2UserId,
    )
  })

  afterAll(async () => {
    if (originalMax === undefined) delete process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER']
    else process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'] = originalMax

    const runs = await prisma.selectionMatchRun.findMany({
      where: { roundId },
      select: { id: true },
    })
    const runIds = runs.map((r) => r.id)
    const shortlists = await prisma.teacherShortlist.findMany({
      where: { roundId },
      select: { id: true },
    })

    await prisma.auditLog.deleteMany({
      where: { targetId: { in: [...runIds, ...shortlists.map((s) => s.id), roundId] } },
    })
    await prisma.selectionMatchResult.deleteMany({ where: { runId: { in: runIds } } })
    await prisma.selectionMatchRun.deleteMany({ where: { roundId } })
    await prisma.teacherTopicPriority.deleteMany({ where: { roundId } })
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
    await prisma.graduationBatch.deleteMany({ where: { id: { in: [batchId] } } })
    await prisma.studentProfile.deleteMany({ where: { id: { in: createdStudentProfileIds } } })
    await prisma.teacherProfile.deleteMany({ where: { id: { in: createdTeacherIds } } })
    await prisma.personnelProfile.deleteMany({ where: { id: { in: createdPersonnelIds } } })
    await prisma.userRole.deleteMany({ where: { id: { in: createdUserRoleIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    for (const orgId of createdOrgIds.toReversed()) {
      await prisma.organizationUnit.delete({ where: { id: orgId } })
    }
    await prisma.$disconnect()
  })

  it('教师可保存本人课题优先级（D1 方案 A）并校验归属与连续序号', async () => {
    // T2 设置课题优先级：D 高于 E（尽管教师上限为 1）
    const saved = await shortlistService.saveTopicPriorities(
      {
        roundId,
        items: [
          { topicId: topicD, priority: 1 },
          { topicId: topicE, priority: 2 },
        ],
      },
      teacherT2UserId,
    )
    expect(saved.items.map((i) => i.topicId)).toEqual([topicD, topicE])

    await expect(
      shortlistService.saveTopicPriorities(
        {
          roundId,
          items: [
            { topicId: topicD, priority: 1 },
            { topicId: topicE, priority: 3 },
          ],
        },
        teacherT2UserId,
      ),
    ).rejects.toThrow('连续递增')

    // 不能设置他人课题优先级
    await expect(
      shortlistService.saveTopicPriorities(
        { roundId, items: [{ topicId: topicA, priority: 1 }] },
        teacherT2UserId,
      ),
    ).rejects.toThrow('只能设置本人课题')
  })

  it('教师截止前禁止运行匹配', async () => {
    await expect(matchService.runMatch(roundId, schoolAdminId, schoolScope)).rejects.toThrow(
      '尚未截止',
    )
  })

  it('运行匹配生成建议与快照：学生志愿顺序、教师 rank 与 D1 容量优先级均生效且不写正式分配', async () => {
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: { teacherEndAt: new Date(Date.now() - 10_000) },
    })

    const run = await matchService.runMatch(roundId, schoolAdminId, schoolScope)
    expect(run.runNo).toBe(1)
    expect(run.status).toBe('SUCCEEDED')

    const overview = await matchService.getLatestMatch(roundId, schoolScope)
    const byStudent = new Map(overview.results.map((r) => [r.batchStudentId, r]))

    // S1 第一志愿 B 被保留（学生志愿顺序优先）
    expect(byStudent.get(bsIds[0]!)?.outcome).toBe('MATCHED')
    expect(byStudent.get(bsIds[0]!)?.topicId).toBe(topicB)
    expect(byStudent.get(bsIds[0]!)?.studentPriority).toBe(1)

    // A 课题按教师 rank 保留 S3
    expect(byStudent.get(bsIds[2]!)?.topicId).toBe(topicA)
    expect(byStudent.get(bsIds[1]!)?.outcome).toBe('CONFLICT')

    // S4 未被教师 B 短名单选中
    expect(byStudent.get(bsIds[3]!)?.outcome).toBe('UNMATCHED')
    expect(byStudent.get(bsIds[3]!)?.reasonCode).toBe('NOT_SHORTLISTED')

    // T2 上限 2 扣除 1 个手工指导名额后剩余 1，课题优先级 D>E → D 保留 S5，E 无法保留 S6
    expect(byStudent.get(bsIds[4]!)?.topicId).toBe(topicD)
    expect(byStudent.get(bsIds[5]!)?.outcome).toBe('CONFLICT')

    expect(run.statistics.matchedCount).toBe(3)

    // 不直接创建任何正式分配与指导关系
    // 匹配前已有 1 条预占的手工指导关系，运行匹配后仍应为 1 条（不新增正式指导关系）
    expect(await prisma.supervisionAssignment.count({ where: { batchId } })).toBe(1)
    const savedRun = await prisma.selectionMatchRun.findUniqueOrThrow({ where: { id: run.id } })
    expect(savedRun.inputHash).toHaveLength(64)
  })

  it('重复运行幂等；修改教师课题优先级后重跑生成新 run 并淘汰旧快照', async () => {
    const overview = await matchService.getLatestMatch(roundId, schoolScope)
    const prevId = overview.run!.id

    const same = await matchService.runMatch(roundId, schoolAdminId, schoolScope)
    expect(same.id).toBe(prevId)

    // T2 改为 E 优先 → E 匹配 S6，D 不保留 S5
    await shortlistService.saveTopicPriorities(
      {
        roundId,
        items: [
          { topicId: topicE, priority: 1 },
          { topicId: topicD, priority: 2 },
        ],
      },
      teacherT2UserId,
    )

    const next = await matchService.runMatch(roundId, schoolAdminId, schoolScope)
    expect(next.runNo).toBe(2)
    expect(next.inputHash).not.toBe(overview.run!.inputHash)

    const after = await matchService.getLatestMatch(roundId, schoolScope)
    const byStudent = new Map(after.results.map((r) => [r.batchStudentId, r]))
    expect(byStudent.get(bsIds[5]!)?.topicId).toBe(topicE)
    expect(byStudent.get(bsIds[4]!)?.outcome).toBe('CONFLICT')

    const prevRun = await prisma.selectionMatchRun.findUniqueOrThrow({ where: { id: prevId } })
    expect(prevRun.status).toBe('SUPERSEDED')
  })
})
