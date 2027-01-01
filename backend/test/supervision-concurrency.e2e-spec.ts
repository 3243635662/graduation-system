import './fixtures/ensure-test-database.js'
import 'dotenv/config'
import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AuditService } from '../src/modules/audit/audit.service.js'
import { SupervisionService } from '../src/modules/profiles/supervision.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

function setMaxStudents(value: number): void {
  process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'] = String(value)
}

/**
 * 指导关系并发安全与真实审计验收测试
 *
 * 直接连接本地 MySQL 8.4，使用真实 InnoDB 行锁、真实事务、真实历史表与真实 AuditService
 * 执行并发分配/改派/撤销。只创建带唯一后缀的临时组织、用户、档案与批次，
 * 测试结束后按外键顺序清理，不接触任何既有业务数据。
 */
describe('指导关系并发安全（真实数据库）', () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
  const prisma = new PrismaService()
  const service = new SupervisionService(prisma, new AuditService(prisma))

  const originalMax = process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER']
  const createdOrgIds: string[] = []
  const createdUserIds: string[] = []
  const createdPersonnelIds: string[] = []
  const createdTeacherIds: string[] = []
  const createdStudentProfileIds: string[] = []

  let actorId: string
  let batchId: string
  let classId: string
  let testStartedAt: Date
  let teacherA: string
  let teacherB: string
  let teacherC: string
  const studentIds: string[] = []

  async function auditRows(action: string, targetId?: string) {
    return prisma.auditLog.findMany({
      where: {
        action,
        targetType: 'SUPERVISION_ASSIGNMENT',
        ...(targetId ? { targetId } : {}),
        createdAt: { gte: testStartedAt },
      },
      orderBy: { createdAt: 'asc' },
    })
  }

  async function assignOne(
    studentProfileId: string,
    teacherProfileId: string,
    source: 'MANUAL' | 'IMPORT' | 'BIDIRECTIONAL' = 'MANUAL',
  ) {
    return service.assign(
      {
        studentProfileId,
        teacherProfileId,
        batchId,
        isPrimary: true,
        source,
      },
      actorId,
    )
  }

  async function teacherCount(teacherProfileId: string): Promise<number> {
    return prisma.supervisionAssignment.count({ where: { batchId, teacherProfileId } })
  }

  async function clearAssignments(): Promise<void> {
    await prisma.supervisionAssignment.deleteMany({ where: { batchId } })
  }

  beforeAll(async () => {
    testStartedAt = new Date()
    await prisma.$connect()

    const admin = await prisma.user.findFirst({
      where: { email: process.env['SUPER_ADMIN_EMAIL'], deletedAt: null },
      select: { id: true },
    })

    if (!admin) throw new Error('缺少可用于测试的 SUPER_ADMIN 账号')
    actorId = admin.id

    const school = await prisma.organizationUnit.findFirst({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    if (!school) throw new Error('缺少学校根组织')

    const department = await prisma.organizationUnit.create({
      data: {
        name: `指导并发学院-${suffix}`,
        code: `T-S0-DEPT-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
        createdById: actorId,
      },
      select: { id: true },
    })

    const major = await prisma.organizationUnit.create({
      data: {
        name: `指导并发专业-${suffix}`,
        code: `T-S0-MAJOR-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
        createdById: actorId,
      },
      select: { id: true },
    })

    const klass = await prisma.organizationUnit.create({
      data: {
        name: `指导并发班级-${suffix}`,
        code: `T-S0-CLASS-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
        createdById: actorId,
      },
      select: { id: true },
    })

    createdOrgIds.push(department.id, major.id, klass.id)
    classId = klass.id

    const teacherIds: string[] = []
    for (const label of ['A', 'B', 'C']) {
      const user = await prisma.user.create({
        data: {
          email: `s0-teacher-${label}-${suffix}@example.test`,
          passwordHash: 'not-a-real-hash',
          realName: `并发教师${label}`,
          status: 'ACTIVE',
        },
        select: { id: true },
      })
      createdUserIds.push(user.id)

      const personnel = await prisma.personnelProfile.create({
        data: {
          userId: user.id,
          employeeNo: `T-S0-E${label}-${suffix}`,
          primaryOrganizationUnitId: department.id,
          createdById: actorId,
        },
        select: { id: true },
      })
      createdPersonnelIds.push(personnel.id)

      const teacher = await prisma.teacherProfile.create({
        data: {
          personnelProfileId: personnel.id,
          teacherNo: `T-S0-${label}-${suffix}`,
          createdById: actorId,
        },
        select: { id: true },
      })
      createdTeacherIds.push(teacher.id)
      teacherIds.push(teacher.id)
    }

    teacherA = teacherIds[0]
    teacherB = teacherIds[1]
    teacherC = teacherIds[2]

    const batch = await prisma.graduationBatch.create({
      data: {
        code: `T-S0-BATCH-${suffix}`,
        name: `指导并发批次-${suffix}`,
        academicYear: 2026,
        status: 'ACTIVE',
        createdById: actorId,
      },
      select: { id: true },
    })
    batchId = batch.id

    for (let index = 1; index <= 5; index += 1) {
      const user = await prisma.user.create({
        data: {
          email: `s0-student-${index}-${suffix}@example.test`,
          passwordHash: 'not-a-real-hash',
          realName: `并发学生${index}`,
          status: 'ACTIVE',
        },
        select: { id: true },
      })
      createdUserIds.push(user.id)

      const profile = await prisma.studentProfile.create({
        data: {
          userId: user.id,
          studentNo: `T-S0-S${index}-${suffix}`.slice(0, 32),
          name: `并发学生${index}`,
          classId: klass.id,
          createdById: actorId,
        },
        select: { id: true },
      })
      createdStudentProfileIds.push(profile.id)
      studentIds.push(profile.id)

      await prisma.batchStudent.create({
        data: {
          batchId,
          studentProfileId: profile.id,
          status: 'ACTIVE',
          createdById: actorId,
        },
      })
    }
  })

  afterAll(async () => {
    if (originalMax === undefined) delete process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER']
    else process.env['SUPERVISION_MAX_STUDENTS_PER_TEACHER'] = originalMax

    const historyRows = await prisma.supervisionAssignmentHistory.findMany({
      where: { batchId },
      select: { assignmentId: true },
    })
    const currentRows = await prisma.supervisionAssignment.findMany({
      where: { batchId },
      select: { id: true },
    })
    const assignmentIds = [
      ...new Set([
        ...historyRows.map((row) => row.assignmentId),
        ...currentRows.map((row) => row.id),
      ]),
    ]

    await prisma.auditLog.deleteMany({
      where: { targetType: 'SUPERVISION_ASSIGNMENT', targetId: { in: assignmentIds } },
    })
    await prisma.supervisionAssignmentHistory.deleteMany({ where: { batchId } })
    await prisma.supervisionAssignment.deleteMany({ where: { batchId } })
    await prisma.batchStudent.deleteMany({ where: { batchId } })
    await prisma.graduationBatch.delete({ where: { id: batchId } })
    await prisma.studentProfile.deleteMany({ where: { id: { in: createdStudentProfileIds } } })
    await prisma.teacherProfile.deleteMany({ where: { id: { in: createdTeacherIds } } })
    await prisma.personnelProfile.deleteMany({ where: { id: { in: createdPersonnelIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })

    for (const orgId of createdOrgIds.toReversed()) {
      await prisma.organizationUnit.delete({ where: { id: orgId } })
    }

    await prisma.$disconnect()
  })

  it('场景 A：上限为 1 时并发建立指导关系，最多一个成功', async () => {
    await clearAssignments()
    setMaxStudents(1)

    expect(await teacherCount(teacherA)).toBe(0)

    const results = await Promise.allSettled([
      assignOne(studentIds[0], teacherA, 'MANUAL'),
      assignOne(studentIds[1], teacherA, 'IMPORT'),
    ])

    const fulfilled = results.filter((item) => item.status === 'fulfilled')
    const rejected = results.filter((item) => item.status === 'rejected')

    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason.message).toContain('已达上限')

    const rows = await prisma.supervisionAssignment.findMany({
      where: { batchId, teacherProfileId: teacherA },
    })

    expect(rows).toHaveLength(1)

    const createAudits = await auditRows('supervision.assignment.create')
    expect(createAudits).toHaveLength(1)
    expect(createAudits[0]).toMatchObject({
      targetId: rows[0].id,
      scopeOrgUnitId: classId,
      actorUserId: actorId,
    })
    expect(createAudits[0].scopeOrgUnitId).not.toBe(batchId)
    expect(createAudits[0].after).toMatchObject({ batchId })
  })

  it('场景 C：撤销与分配并发，串行化后人数正确且历史完整', async () => {
    setMaxStudents(1)

    const existing = await prisma.supervisionAssignment.findMany({
      where: { batchId, teacherProfileId: teacherA },
    })
    expect(existing).toHaveLength(1)
    const current = existing[0]
    const otherStudent = studentIds.find((id) => id !== current.studentProfileId)!

    const historyBefore = await prisma.supervisionAssignmentHistory.count({ where: { batchId } })

    const [revokeResult, assignResult] = await Promise.allSettled([
      service.revoke(current.id, '并发撤销释放名额', actorId),
      assignOne(otherStudent, teacherA, 'MANUAL'),
    ])

    expect(revokeResult.status).toBe('fulfilled')

    const finalCount = await teacherCount(teacherA)
    const historyAfter = await prisma.supervisionAssignmentHistory.findMany({ where: { batchId } })

    if (assignResult.status === 'fulfilled') {
      expect(finalCount).toBe(1)
      expect(
        await prisma.supervisionAssignment.findFirst({
          where: { batchId, teacherProfileId: teacherA },
        }),
      ).toMatchObject({ studentProfileId: otherStudent })
    } else {
      expect((assignResult as PromiseRejectedResult).reason.message).toContain('已达上限')
      expect(finalCount).toBe(0)
    }

    expect(historyAfter.length).toBe(historyBefore + 1)
    expect(historyAfter.at(-1)).toMatchObject({
      assignmentId: current.id,
      revocationReason: 'MANUAL',
      reason: '并发撤销释放名额',
    })
    const revokeAudits = await auditRows('supervision.assignment.revoke', current.id)
    expect(revokeAudits).toHaveLength(1)
    expect(revokeAudits[0]).toMatchObject({ scopeOrgUnitId: classId })
    expect(revokeAudits[0].scopeOrgUnitId).not.toBe(batchId)
    expect(revokeAudits[0].after).toMatchObject({ batchId })
  })

  it('场景 B：目标教师剩余容量只有 1 时并发改派，最多一个成功', async () => {
    await clearAssignments()
    setMaxStudents(2)

    await assignOne(studentIds[2], teacherB, 'MANUAL')
    await assignOne(studentIds[3], teacherB, 'MANUAL')
    await assignOne(studentIds[4], teacherC, 'MANUAL')
    expect(await teacherCount(teacherB)).toBe(2)
    expect(await teacherCount(teacherC)).toBe(1)

    const [assignmentB1, assignmentB2] = await prisma.supervisionAssignment.findMany({
      where: { batchId, teacherProfileId: teacherB },
      orderBy: { createdAt: 'asc' },
    })

    const historyBefore = await prisma.supervisionAssignmentHistory.count({ where: { batchId } })
    const auditBefore = (await auditRows('supervision.assignment.reassign')).length

    const results = await Promise.allSettled([
      service.reassign(
        assignmentB1.id,
        { teacherProfileId: teacherC, source: 'MANUAL', reason: '并发改派-1' },
        actorId,
      ),
      service.reassign(
        assignmentB2.id,
        { teacherProfileId: teacherC, source: 'MANUAL', reason: '并发改派-2' },
        actorId,
      ),
    ])

    const fulfilled = results.filter((item) => item.status === 'fulfilled')
    const rejected = results.filter((item) => item.status === 'rejected')

    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason.message).toContain('已达上限')

    expect(await teacherCount(teacherC)).toBe(2)
    expect(await teacherCount(teacherB)).toBe(1)
    expect(
      (await prisma.supervisionAssignmentHistory.count({ where: { batchId } })) - historyBefore,
    ).toBe(1)
    const reassignAudits = await auditRows('supervision.assignment.reassign')
    expect(reassignAudits.length - auditBefore).toBe(1)
    expect(reassignAudits.at(-1)).toMatchObject({ scopeOrgUnitId: classId })
    expect(reassignAudits.at(-1)?.scopeOrgUnitId).not.toBe(batchId)
    expect(reassignAudits.at(-1)?.after).toMatchObject({ batchId })
  })

  it('场景 D：双教师反向并发改派按固定锁顺序执行，不发生死锁', async () => {
    await clearAssignments()
    setMaxStudents(2)

    let assignmentB: { id: string } = await assignOne(studentIds[2], teacherB, 'MANUAL')
    let assignmentC: { id: string } = await assignOne(studentIds[4], teacherC, 'MANUAL')

    const historyBefore = await prisma.supervisionAssignmentHistory.count({ where: { batchId } })

    for (let round = 0; round < 3; round += 1) {
      const results = await Promise.allSettled([
        service.reassign(
          assignmentB.id,
          { teacherProfileId: teacherC, source: 'MANUAL', reason: `反向改派-B到C-${round}` },
          actorId,
        ),
        service.reassign(
          assignmentC.id,
          { teacherProfileId: teacherB, source: 'MANUAL', reason: `反向改派-C到B-${round}` },
          actorId,
        ),
      ])

      const rejected = results.filter((item) => item.status === 'rejected')

      expect(rejected).toHaveLength(0)
      expect(await teacherCount(teacherB)).toBe(1)
      expect(await teacherCount(teacherC)).toBe(1)

      const nextB = await prisma.supervisionAssignment.findFirstOrThrow({
        where: { batchId, teacherProfileId: teacherB },
      })
      const nextC = await prisma.supervisionAssignment.findFirstOrThrow({
        where: { batchId, teacherProfileId: teacherC },
      })
      assignmentB = nextB
      assignmentC = nextC
    }

    expect(
      (await prisma.supervisionAssignmentHistory.count({ where: { batchId } })) - historyBefore,
    ).toBe(6)
  })

  it('场景 E：外部事务已有 MVCC 读视图时，assign(..., tx) 仍按最新容量拒绝', async () => {
    await clearAssignments()
    setMaxStudents(1)

    const createAuditBefore = (await auditRows('supervision.assignment.create')).length

    // 外部事务先做普通 SELECT 建立读视图（此时 teacherA 人数为 0），
    // 随后另一事务完成对该教师的分配，最后在外部事务内复用 tx 调用 assign。
    await prisma.$transaction(async (tx) => {
      await tx.graduationBatch.findFirst({ where: { id: batchId } })
      await tx.supervisionAssignment.count({ where: { batchId, teacherProfileId: teacherA } })

      await assignOne(studentIds[0], teacherA, 'MANUAL')
      expect(await teacherCount(teacherA)).toBe(1)

      await expect(
        service.assign(
          {
            studentProfileId: studentIds[1],
            teacherProfileId: teacherA,
            batchId,
            isPrimary: true,
            source: 'MANUAL',
          },
          actorId,
          tx,
        ),
      ).rejects.toThrow('已达上限')
    })

    expect(await teacherCount(teacherA)).toBe(1)
    expect((await auditRows('supervision.assignment.create')).length - createAuditBefore).toBe(1)
  })

  it('真实 AuditService：assign/revoke/reassign 业务与审计同事务一致且组织范围合法', async () => {
    await clearAssignments()
    setMaxStudents(2)

    const created = await assignOne(studentIds[0], teacherA, 'MANUAL')
    const createAudit = await auditRows('supervision.assignment.create', created.id)
    expect(createAudit).toHaveLength(1)
    expect(createAudit[0].scopeOrgUnitId).toBe(classId)
    expect(createAudit[0].after).toMatchObject({ batchId })

    const reassigned = await service.reassign(
      created.id,
      { teacherProfileId: teacherB, source: 'MANUAL', reason: '真实审计一致性验证' },
      actorId,
    )
    const reassignAudit = await auditRows('supervision.assignment.reassign', reassigned.id)
    expect(reassignAudit).toHaveLength(1)
    expect(reassignAudit[0].scopeOrgUnitId).toBe(classId)
    expect(reassignAudit[0].after).toMatchObject({ batchId })

    await service.revoke(reassigned.id, '真实审计一致性撤销', actorId)
    const revokeAudit = await auditRows('supervision.assignment.revoke', reassigned.id)
    expect(revokeAudit).toHaveLength(1)
    expect(revokeAudit[0].scopeOrgUnitId).toBe(classId)
    expect(revokeAudit[0].after).toMatchObject({ batchId })
    expect(await prisma.supervisionAssignment.count({ where: { id: reassigned.id } })).toBe(0)

    // 容量拒绝时不得留下审计记录
    setMaxStudents(1)
    await assignOne(studentIds[2], teacherC, 'MANUAL')
    const before = (await auditRows('supervision.assignment.create')).length
    await expect(assignOne(studentIds[3], teacherC, 'MANUAL')).rejects.toThrow('已达上限')
    expect((await auditRows('supervision.assignment.create')).length).toBe(before)
  })
})
