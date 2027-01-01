import './fixtures/ensure-test-database.js'
import 'dotenv/config'
import { randomUUID } from 'node:crypto'

import { PermissionCode } from '@graduation/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AuditService } from '../src/modules/audit/audit.service.js'
import { CoordinatorEligibilityService } from '../src/modules/profiles/coordinator-eligibility.service.js'
import { SupervisionService } from '../src/modules/profiles/supervision.service.js'
import { OrganizationScopeService } from '../src/modules/rbac/authorization/organization-scope.service.js'
import { PermissionService } from '../src/modules/rbac/authorization/permission.service.js'
import { OrganizationDisableCheckService } from '../src/modules/rbac/organizations/organization-disable-check.service.js'
import { OrganizationService } from '../src/modules/rbac/organizations/organization.service.js'
import { SelectionCoordinationService } from '../src/modules/selection/selection-coordination.service.js'
import { SelectionMatchService } from '../src/modules/selection/selection-match.service.js'
import { SelectionPublishService } from '../src/modules/selection/selection-publish.service.js'
import { SelectionService } from '../src/modules/selection/selection.service.js'
import { StudentPreferenceService } from '../src/modules/selection/student-preference.service.js'
import { TeacherShortlistService } from '../src/modules/selection/teacher-shortlist.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 双向选择 P5：院系协调与统一发布（真实数据库）
 */
describe('双向选择 P5：协调与统一发布（真实数据库）', () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
  const prisma = new PrismaService()
  const audit = new AuditService(prisma)
  const supervision = new SupervisionService(prisma, audit)
  const selectionService = new SelectionService(prisma, audit)
  const prefService = new StudentPreferenceService(prisma, audit)
  const shortlistService = new TeacherShortlistService(prisma, audit)
  const matchService = new SelectionMatchService(prisma, audit)
  const coordination = new SelectionCoordinationService(prisma, audit)
  const publishService = new SelectionPublishService(prisma, supervision, audit)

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
  const createdAdjustmentIds: string[] = []

  let schoolAdminId: string
  let schoolScope: Awaited<ReturnType<OrganizationScopeService['resolve']>>
  let classId: string
  let batchId: string
  let roundId: string
  let topicA: string
  let topicB: string
  let topicC: string
  const studentUserIds: string[] = []
  const bsIds: string[] = []
  const teacherUserIds: string[] = []

  async function createUser(label: string, realName: string) {
    const user = await prisma.user.create({
      data: {
        email: `s1-p5-${label}-${suffix}@example.test`,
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
    const uid = await createUser(`teacher-${label}`, `P5教师${label}`)
    teacherUserIds.push(uid)
    const pp = await prisma.personnelProfile.create({
      data: {
        userId: uid,
        employeeNo: `P5E${label}-${suffix}`.slice(0, 32),
        primaryOrganizationUnitId: deptId,
      },
      select: { id: true },
    })
    createdPersonnelIds.push(pp.id)
    const tp = await prisma.teacherProfile.create({
      data: { personnelProfileId: pp.id, teacherNo: `P5T${label}-${suffix}`.slice(0, 32) },
      select: { id: true },
    })
    createdTeacherIds.push(tp.id)
    return tp.id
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
        title: `P5课题${code}`,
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
        name: `P5学院-${suffix}`,
        code: `T-P5-D-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
      },
      select: { id: true },
    })
    const major = await prisma.organizationUnit.create({
      data: {
        name: `P5专业-${suffix}`,
        code: `T-P5-M-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
      },
      select: { id: true },
    })
    const klass = await prisma.organizationUnit.create({
      data: {
        name: `P5班级-${suffix}`,
        code: `T-P5-C-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
      },
      select: { id: true },
    })
    createdOrgIds.push(department.id, major.id, klass.id)
    classId = klass.id

    schoolAdminId = await createUser('admin', 'P5管理员')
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

    const t1 = await createTeacher('1', department.id)
    const t2 = await createTeacher('2', department.id)
    const t3 = await createTeacher('3', department.id)

    const batch = await prisma.graduationBatch.create({
      data: {
        code: `T-P5-B-${suffix}`,
        name: `P5批次-${suffix}`,
        academicYear: 2031,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    batchId = batch.id
    topicA = await createTopic('A', t1)
    topicB = await createTopic('B', t2)
    topicC = await createTopic('C', t3)

    const parts: Array<{ batchStudentId: string; mode: 'BIDIRECTIONAL' }> = []
    for (let i = 1; i <= 4; i += 1) {
      const uid = await createUser(`stu-${i}`, `P5学生${i}`)
      studentUserIds.push(uid)
      const profile = await prisma.studentProfile.create({
        data: {
          userId: uid,
          studentNo: `P5S${i}-${suffix}`.slice(0, 32),
          name: `P5学生${i}`,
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

    await prefService.submitMyPreference(
      { roundId, items: [{ topicId: topicA, priority: 1 }], riskAcknowledged: true },
      studentUserIds[0]!,
    )
    await prefService.submitMyPreference(
      { roundId, items: [{ topicId: topicB, priority: 1 }], riskAcknowledged: true },
      studentUserIds[1]!,
    )
    await prefService.submitMyPreference(
      { roundId, items: [{ topicId: topicA, priority: 1 }], riskAcknowledged: true },
      studentUserIds[2]!,
    )
    await prefService.submitMyPreference(
      { roundId, items: [{ topicId: topicC, priority: 1 }], riskAcknowledged: true },
      studentUserIds[3]!,
    )

    // 先开放教师拟接收窗口以保存短名单
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: {
        preferenceEndAt: new Date('2020-01-10T00:00:00.000Z'),
        teacherStartAt: new Date('2020-01-11T00:00:00.000Z'),
      },
    })
    await shortlistService.saveShortlist(
      topicA,
      { roundId, rankItems: [{ batchStudentId: bsIds[0]!, rank: 1 }] },
      teacherUserIds[0]!,
    )

    // 教师窗口截止后运行匹配
    await prisma.selectionRound.update({
      where: { id: roundId },
      data: { teacherEndAt: new Date(Date.now() - 10_000) },
    })
    await matchService.runMatch(roundId, schoolAdminId, schoolScope)
  })

  afterAll(async () => {
    const adj = await prisma.manualAdjustment.findMany({ where: { roundId }, select: { id: true } })
    const asg = await prisma.studentTopicAssignment.findMany({
      where: { roundId },
      select: { id: true },
    })

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        await prisma.auditLog.deleteMany({
          where: { targetId: { in: [...adj.map((a) => a.id), ...asg.map((a) => a.id), roundId] } },
        })
        await prisma.studentTopicAssignmentHistory.deleteMany({ where: { batchId } })
        await prisma.studentTopicAssignment.deleteMany({ where: { roundId } })
        await prisma.supervisionAssignmentHistory.deleteMany({ where: { batchId } })
        await prisma.supervisionAssignment.deleteMany({ where: { batchId } })
        await prisma.manualAdjustment.deleteMany({ where: { roundId } })
        await prisma.selectionExitRecord.deleteMany({ where: { roundId } })
        await prisma.selectionCoordinationDecision.deleteMany({ where: { roundId } })
        const runs = await prisma.selectionMatchRun.findMany({
          where: { roundId },
          select: { id: true },
        })
        await prisma.selectionMatchResult.deleteMany({
          where: { runId: { in: runs.map((r) => r.id) } },
        })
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
        await prisma.batchStudent.deleteMany({ where: { batchId } })
        await prisma.graduationBatch.deleteMany({ where: { id: { in: [batchId] } } })
        await prisma.studentProfile.deleteMany({ where: { id: { in: createdStudentProfileIds } } })
        await prisma.teacherProfile.deleteMany({ where: { id: { in: createdTeacherIds } } })
        await prisma.personnelProfile.deleteMany({ where: { id: { in: createdPersonnelIds } } })
        await prisma.userRole.deleteMany({ where: { id: { in: createdUserRoleIds } } })
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
        for (const orgId of createdOrgIds.toReversed()) {
          await prisma.organizationUnit.delete({ where: { id: orgId } }).catch(() => undefined)
        }
        break
      } catch (error) {
        if (attempt === 4) throw error
        await new Promise((r) => setTimeout(r, 300 * attempt))
      }
    }
    await prisma.$disconnect()
  })

  it('未全员明确处理时发布门禁拒绝并给出 blockers', async () => {
    const preview = await publishService.previewPublish(roundId, schoolScope)
    expect(preview.canPublish).toBe(false)
    expect(preview.blockers.length).toBe(4)

    await expect(publishService.publishRound(roundId, schoolAdminId, schoolScope)).rejects.toThrow(
      '无法统一发布',
    )
    expect(await prisma.studentTopicAssignment.count({ where: { roundId } })).toBe(0)
  })

  it('人工调剂不可由管理员单方面强制确认；三方齐备后仅 ADMIN_CONFIRMED 待发布', async () => {
    const adj = await coordination.proposeAdjustment(
      roundId,
      { batchStudentId: bsIds[1]!, toTopicId: topicB, reason: '调剂至 B 课题' },
      schoolAdminId,
      schoolScope,
    )
    createdAdjustmentIds.push(adj.id)

    // 无任何确认 → 拒绝
    await expect(
      coordination.adminDecideAdjustment(
        adj.id,
        { decision: 'CONFIRM' },
        schoolAdminId,
        schoolScope,
      ),
    ).rejects.toThrow('管理员不能单方面确认调剂')

    // 仅学生确认 → 仍拒绝管理员确认
    const afterStudent = await coordination.confirmMyAdjustment(
      adj.id,
      { decision: 'ACCEPT' },
      studentUserIds[1]!,
    )
    expect(afterStudent.status).toBe('STUDENT_CONFIRMED')
    await expect(
      coordination.adminDecideAdjustment(
        adj.id,
        { decision: 'CONFIRM' },
        schoolAdminId,
        schoolScope,
      ),
    ).rejects.toThrow('管理员不能单方面确认调剂')

    // 非目标教师不能确认
    await expect(
      coordination.confirmAdjustmentByParty(
        adj.id,
        'TEACHER',
        { decision: 'ACCEPT' },
        teacherUserIds[2]!,
      ),
    ).rejects.toThrow('目标指导教师本人')

    // 目标教师确认 → BOTH_CONFIRMED
    const both = await coordination.confirmMyAdjustment(
      adj.id,
      { decision: 'ACCEPT' },
      teacherUserIds[1]!,
    )
    expect(both.status).toBe('BOTH_CONFIRMED')

    // 管理员确认 → ADMIN_CONFIRMED，但仍不写正式分配
    const adminConfirmed = await coordination.adminDecideAdjustment(
      adj.id,
      { decision: 'CONFIRM' },
      schoolAdminId,
      schoolScope,
    )
    expect(adminConfirmed.status).toBe('ADMIN_CONFIRMED')
    expect(await prisma.studentTopicAssignment.count({ where: { roundId } })).toBe(0)
  })

  it('被拒绝的调剂单不可直接标记 MANUAL_ASSIGN，可重新发起；退出须审批 APPROVED', async () => {
    // S4 的第一次调剂被教师拒绝
    const rejectedAdj = await coordination.proposeAdjustment(
      roundId,
      { batchStudentId: bsIds[3]!, toTopicId: topicC, reason: '首次调剂尝试' },
      schoolAdminId,
      schoolScope,
    )
    const rej = await coordination.confirmMyAdjustment(
      rejectedAdj.id,
      { decision: 'REJECT', reason: '学生希望其他课题' },
      studentUserIds[3]!,
    )
    expect(rej.status).toBe('REJECTED')

    await expect(
      coordination.saveDecisions(
        roundId,
        {
          items: [
            {
              batchStudentId: bsIds[3]!,
              decisionType: 'MANUAL_ASSIGN',
              resolutionRefId: rejectedAdj.id,
            },
          ],
        },
        schoolAdminId,
        schoolScope,
      ),
    ).rejects.toThrow('ADMIN_CONFIRMED')

    // 重新发起并成功三方确认
    const adj2 = await coordination.proposeAdjustment(
      roundId,
      { batchStudentId: bsIds[3]!, toTopicId: topicC, reason: '重新调剂' },
      schoolAdminId,
      schoolScope,
    )
    await coordination.confirmMyAdjustment(adj2.id, { decision: 'ACCEPT' }, studentUserIds[3]!)
    await coordination.confirmMyAdjustment(adj2.id, { decision: 'ACCEPT' }, teacherUserIds[2]!)
    await coordination.adminDecideAdjustment(
      adj2.id,
      { decision: 'CONFIRM' },
      schoolAdminId,
      schoolScope,
    )

    // S3 走退出：学生提出后被拒绝，再由管理员提出排除并批准
    const myExit = await coordination.proposeMyExit(
      roundId,
      '个人原因不想参加双选',
      studentUserIds[2]!,
    )
    await coordination.decideExit(myExit.id, { decision: 'REJECT' }, schoolAdminId, schoolScope)

    const adminExit = await coordination.proposeExitByAdmin(
      roundId,
      { batchStudentId: bsIds[2]!, exitType: 'ADMIN_EXCLUDE', reason: '院系确认不参加本轮双选' },
      schoolAdminId,
      schoolScope,
    )
    const approved = await coordination.decideExit(
      adminExit.id,
      { decision: 'APPROVE' },
      schoolAdminId,
      schoolScope,
    )
    expect(approved.status).toBe('APPROVED')
  })

  it('全员明确终态后统一发布：成对创建正式分配与指导关系，重复发布幂等', async () => {
    // 采纳 S1 匹配建议（A 课题）
    await coordination.saveDecisions(
      roundId,
      { items: [{ batchStudentId: bsIds[0]!, decisionType: 'ADOPT_MATCH' }] },
      schoolAdminId,
      schoolScope,
    )

    const preview = await publishService.previewPublish(roundId, schoolScope)
    expect(preview.canPublish).toBe(true)
    expect(preview.blockers).toHaveLength(0)

    const result = await publishService.publishRound(roundId, schoolAdminId, schoolScope)
    expect(result.assignedCount).toBe(3)
    expect(result.exitedCount).toBe(1)

    const assignments = await prisma.studentTopicAssignment.findMany({
      where: { roundId },
      orderBy: { batchStudentId: 'asc' },
    })
    expect(assignments).toHaveLength(3)
    expect(assignments.map((a) => a.batchStudentId).sort()).toEqual(
      [bsIds[0], bsIds[1], bsIds[3]].sort(),
    )
    expect(assignments.find((a) => a.batchStudentId === bsIds[1]!)?.source).toBe(
      'MANUAL_ADJUSTMENT',
    )
    expect(assignments.find((a) => a.batchStudentId === bsIds[0]!)?.source).toBe('SELECTION')

    const supervisions = await prisma.supervisionAssignment.findMany({ where: { batchId } })
    expect(supervisions).toHaveLength(3)
    expect(supervisions.every((s) => s.source === 'BIDIRECTIONAL')).toBe(true)

    // 重复发布幂等
    const second = await publishService.publishRound(roundId, schoolAdminId, schoolScope)
    expect(second.assignedCount).toBe(3)
    expect(await prisma.studentTopicAssignment.count({ where: { roundId } })).toBe(3)
    expect(await prisma.supervisionAssignment.count({ where: { batchId } })).toBe(3)

    // 发布后不可再发起调剂
    await expect(
      coordination.proposeAdjustment(
        roundId,
        { batchStudentId: bsIds[0]!, toTopicId: topicC, reason: '发布后尝试调整' },
        schoolAdminId,
        schoolScope,
      ),
    ).rejects.toThrow('已发布')
  })
})
