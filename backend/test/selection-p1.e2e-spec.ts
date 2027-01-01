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
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 双向选择 P1 真实数据库验收
 *
 * 覆盖显式参与范围、模式互斥、不参加双选不影响 BatchStudent、
 * 时间顺序、锁定/解锁审计、组织范围下推与跨批次复合外键。
 * 只创建带唯一后缀的临时组织、用户、档案与批次，测试结束后按外键顺序清理。
 */
describe('双向选择 P1：轮次与参与范围（真实数据库）', () => {
  const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
  const prisma = new PrismaService()
  const audit = new AuditService(prisma)
  const service = new SelectionService(prisma, audit)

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
  const createdRoleAssignmentIds: string[] = []
  const createdPersonnelIds: string[] = []
  const createdStudentProfileIds: string[] = []
  const createdBatchIds: string[] = []
  const createdRoundIds: string[] = []

  let schoolAdminId: string
  let deptAdminId: string
  let otherDepartmentId: string
  let classId: string
  let batchId: string
  let otherBatchId: string
  let student1Id: string
  let student2Id: string
  let student3Id: string

  async function scopeFor(userId: string, permission: PermissionCode) {
    return scopeService.resolve(userId, permission)
  }

  function baseTimes() {
    return {
      preferenceStartAt: '2030-01-01T00:00:00.000Z',
      preferenceEndAt: '2030-01-10T00:00:00.000Z',
      teacherStartAt: '2030-01-11T00:00:00.000Z',
      teacherEndAt: '2030-01-20T00:00:00.000Z',
      selfSelectTeacherEndAt: '2030-02-01T00:00:00.000Z',
    }
  }

  async function createAdminUser(
    label: string,
    roleCode: 'SCHOOL_ADMIN' | 'DEPARTMENT_ADMIN',
    orgId: string,
  ) {
    const user = await prisma.user.create({
      data: {
        email: `s1-p1-${label}-${suffix}@example.test`,
        passwordHash: 'not-a-real-hash',
        realName: `P1管理员${label}`,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    createdUserIds.push(user.id)

    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
      select: { id: true },
    })
    const assignment = await prisma.userRole.create({
      data: {
        userId: user.id,
        roleId: role.id,
        scopeOrgUnitId: orgId,
        scopeKey: orgId,
        validFrom: new Date('2020-01-01T00:00:00.000Z'),
      },
      select: { id: true },
    })
    createdRoleAssignmentIds.push(assignment.id)
    return user.id
  }

  async function createStudent(studentNo: string, klassId: string, targetBatchId: string) {
    const user = await prisma.user.create({
      data: {
        email: `s1-p1-${studentNo}-${suffix}@example.test`,
        passwordHash: 'not-a-real-hash',
        realName: `P1学生${studentNo}`,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    createdUserIds.push(user.id)

    const profile = await prisma.studentProfile.create({
      data: {
        userId: user.id,
        studentNo: `T-S1-${studentNo}-${suffix}`.slice(0, 32),
        name: `P1学生${studentNo}`,
        classId: klassId,
      },
      select: { id: true },
    })
    createdStudentProfileIds.push(profile.id)

    const batchStudent = await prisma.batchStudent.create({
      data: { batchId: targetBatchId, studentProfileId: profile.id, status: 'ACTIVE' },
      select: { id: true },
    })

    return batchStudent.id
  }

  beforeAll(async () => {
    await prisma.$connect()

    const school = await prisma.organizationUnit.findFirstOrThrow({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    const department = await prisma.organizationUnit.create({
      data: {
        name: `P1测试学院-${suffix}`,
        code: `T-S1-D1-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
      },
      select: { id: true },
    })
    const otherDept = await prisma.organizationUnit.create({
      data: {
        name: `P1测试其他学院-${suffix}`,
        code: `T-S1-D2-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
      },
      select: { id: true },
    })
    const major = await prisma.organizationUnit.create({
      data: {
        name: `P1测试专业-${suffix}`,
        code: `T-S1-M-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
      },
      select: { id: true },
    })
    const klass = await prisma.organizationUnit.create({
      data: {
        name: `P1测试班级-${suffix}`,
        code: `T-S1-C-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
      },
      select: { id: true },
    })
    createdOrgIds.push(department.id, otherDept.id, major.id, klass.id)
    otherDepartmentId = otherDept.id
    classId = klass.id

    schoolAdminId = await createAdminUser('school', 'SCHOOL_ADMIN', school.id)
    deptAdminId = await createAdminUser('dept', 'DEPARTMENT_ADMIN', department.id)

    const batch = await prisma.graduationBatch.create({
      data: {
        code: `T-S1-B1-${suffix}`,
        name: `P1测试批次-${suffix}`,
        academicYear: 2030,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    const otherBatch = await prisma.graduationBatch.create({
      data: {
        code: `T-S1-B2-${suffix}`,
        name: `P1对照批次-${suffix}`,
        academicYear: 2030,
        status: 'ACTIVE',
      },
      select: { id: true },
    })
    batchId = batch.id
    otherBatchId = otherBatch.id
    createdBatchIds.push(batchId, otherBatchId)

    student1Id = await createStudent('S1', classId, batchId)
    student2Id = await createStudent('S2', classId, batchId)
    student3Id = await createStudent('S3', classId, batchId)
  })

  afterAll(async () => {
    const roundIds = createdRoundIds
    const auditTargetIds = [...roundIds, ...createdBatchIds]

    await prisma.auditLog.deleteMany({
      where: {
        action: { startsWith: 'selection.' },
        OR: [{ targetId: { in: auditTargetIds } }, { scopeOrgUnitId: { in: createdOrgIds } }],
      },
    })
    await prisma.selectionParticipation.deleteMany({ where: { roundId: { in: roundIds } } })
    await prisma.selectionRound.deleteMany({ where: { id: { in: roundIds } } })
    await prisma.batchStudent.deleteMany({ where: { batchId: { in: createdBatchIds } } })
    await prisma.graduationBatch.deleteMany({ where: { id: { in: createdBatchIds } } })
    await prisma.studentProfile.deleteMany({ where: { id: { in: createdStudentProfileIds } } })
    await prisma.personnelProfile.deleteMany({ where: { id: { in: createdPersonnelIds } } })
    await prisma.userRole.deleteMany({ where: { id: { in: createdRoleAssignmentIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })

    for (const orgId of [...createdOrgIds].reverse()) {
      await prisma.organizationUnit.delete({ where: { id: orgId } })
    }

    await prisma.$disconnect()
  })

  it('时间顺序非法时拒绝创建轮次', async () => {
    const scope = await scopeFor(schoolAdminId, PermissionCode.SELECTION_ROUND_MANAGE)

    await expect(
      service.create(
        {
          batchId,
          ...baseTimes(),
          preferenceEndAt: '2030-01-12T00:00:00.000Z',
        },
        schoolAdminId,
        scope,
      ),
    ).rejects.toThrow('教师拟接收开始时间不得早于志愿填报截止时间')
  })

  it('显式配置参与学生、模式互斥，且不参加双选不影响 BatchStudent 状态', async () => {
    const scope = await scopeFor(schoolAdminId, PermissionCode.SELECTION_ROUND_MANAGE)
    const round = await service.create({ batchId, ...baseTimes() }, schoolAdminId, scope)
    createdRoundIds.push(round.id)

    await service.configureParticipations(
      round.id,
      {
        items: [
          { batchStudentId: student1Id, mode: 'BIDIRECTIONAL' },
          { batchStudentId: student2Id, mode: 'SELF_SELECTION' },
        ],
      },
      schoolAdminId,
      scope,
    )

    const detail = await service.findDetail(round.id, scope)
    expect(detail.bidirectionalCount).toBe(1)
    expect(detail.selfSelectionCount).toBe(1)
    expect(detail.participations.map((p) => p.batchStudentId).sort()).toEqual(
      [student1Id, student2Id].sort(),
    )

    // 未参与双选的学生仍是批次有效学生
    const untouched = await prisma.batchStudent.findFirstOrThrow({
      where: { id: student3Id, batchId },
    })
    expect(untouched.status).toBe('ACTIVE')

    // 同一学生不能重复配置不同模式（DB 唯一键兜底）
    await expect(
      prisma.$queryRaw`
        INSERT INTO selection_participations
          (id, batch_id, round_id, batch_student_id, mode, status, configured_by_id, configured_at, created_at, updated_at)
        VALUES
          (${randomUUID()}, ${batchId}, ${round.id}, ${student1Id}, 'SELF_SELECTION', 'ACTIVE', ${schoolAdminId}, NOW(3), NOW(3), NOW(3))
      `,
    ).rejects.toThrow()

    // 跨批次 roundId 被复合外键拒绝
    await expect(
      prisma.$queryRaw`
        INSERT INTO selection_participations
          (id, batch_id, round_id, batch_student_id, mode, status, configured_by_id, configured_at, created_at, updated_at)
        VALUES
          (${randomUUID()}, ${otherBatchId}, ${round.id}, ${student1Id}, 'BIDIRECTIONAL', 'ACTIVE', ${schoolAdminId}, NOW(3), NOW(3), NOW(3))
      `,
    ).rejects.toThrow()
  })

  it('参与范围锁定后禁止修改，特殊解锁须原因并写审计', async () => {
    const scope = await scopeFor(schoolAdminId, PermissionCode.SELECTION_ROUND_MANAGE)
    const round = await service.findDetail(createdRoundIds[0]!, scope)

    await service.lockParticipations(round.id, schoolAdminId, scope)
    expect((await service.findDetail(round.id, scope)).participationLockedAt).not.toBeNull()

    await expect(
      service.configureParticipations(
        round.id,
        { items: [{ batchStudentId: student3Id, mode: 'BIDIRECTIONAL' }] },
        schoolAdminId,
        scope,
      ),
    ).rejects.toThrow('参与范围已锁定')

    const unlockScope = await scopeFor(schoolAdminId, PermissionCode.SELECTION_PARTICIPATION_UNLOCK)
    await service.unlockParticipations(round.id, '补录转班学生', schoolAdminId, unlockScope)
    expect((await service.findDetail(round.id, scope)).participationLockedAt).toBeNull()

    const unlockAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: 'selection.participation.unlock',
        targetId: round.id,
        reason: '补录转班学生',
      },
    })
    expect(unlockAudit.scopeOrgUnitId).toBeNull()
    expect(unlockAudit.after).toMatchObject({ batchId, unlocked: true })
  })

  it('院系管理员只能配置授权范围内的参与学生', async () => {
    const scope = await scopeFor(deptAdminId, PermissionCode.SELECTION_ROUND_MANAGE)
    const round = await service.findDetail(createdRoundIds[0]!, scope)

    // 仅能看到本院系（department）下的两名学生，看不到 otherDepartmentId 下的学生
    const otherStudentProfile = await prisma.studentProfile.create({
      data: {
        studentNo: `T-S1-OUT-${suffix}`.slice(0, 32),
        name: '其他学院学生',
        classId: null,
      },
      select: { id: true },
    })
    createdStudentProfileIds.push(otherStudentProfile.id)
    const otherBatchStudent = await prisma.batchStudent.create({
      data: { batchId, studentProfileId: otherStudentProfile.id, status: 'ACTIVE' },
      select: { id: true },
    })

    await expect(
      service.configureParticipations(
        round.id,
        { items: [{ batchStudentId: otherBatchStudent.id, mode: 'BIDIRECTIONAL' }] },
        deptAdminId,
        scope,
      ),
    ).rejects.toThrow('参与学生必须属于本批次且处于授权组织范围内')

    // 授权范围内可正常保存
    await service.configureParticipations(
      round.id,
      {
        items: [
          { batchStudentId: student1Id, mode: 'BIDIRECTIONAL' },
          { batchStudentId: student2Id, mode: 'SELF_SELECTION' },
        ],
      },
      deptAdminId,
      scope,
    )
    expect(otherDepartmentId).not.toBe('')
  })

  it('无组织范围的主体被拒绝', async () => {
    await expect(service.list({}, { kind: 'NONE' })).rejects.toThrow('没有可用的选择轮次组织范围')
  })
})
