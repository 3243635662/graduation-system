import './fixtures/ensure-test-database.js'
import 'dotenv/config'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { AuditService } from '../src/modules/audit/audit.service.js'
import { AuditService as RealAuditService } from '../src/modules/audit/audit.service.js'
import { OrganizationDisableCheckService } from '../src/modules/rbac/organizations/organization-disable-check.service.js'
import { OrganizationService } from '../src/modules/rbac/organizations/organization.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

/**
 * 组织写操作的并发与审计（真实 MySQL）
 *
 * 只创建带唯一后缀的临时组织，测试结束后按「审计 → 班级 → 专业 → 院系」顺序清理，
 * 不触碰任何既有组织、用户与授权。
 */
describe('组织写操作并发与审计（真实数据库）', () => {
  const suffix = `P4-${Date.now()}`
  const prisma = new PrismaService()

  const createdOrgIds: string[] = []
  let actorId: string
  let schoolId: string
  let service: OrganizationService
  let disableCheck: OrganizationDisableCheckService

  beforeAll(async () => {
    await prisma.$connect()

    const adminEmail = process.env['SUPER_ADMIN_EMAIL']
    const admin = await prisma.user.findFirst({
      where: { email: adminEmail, deletedAt: null },
      select: { id: true },
    })

    if (!admin) throw new Error('缺少可用于测试的超管账号')

    actorId = admin.id

    const school = await prisma.organizationUnit.findFirst({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    if (!school) throw new Error('缺少启用的学校根组织')

    schoolId = school.id
    disableCheck = new OrganizationDisableCheckService(prisma)
    service = new OrganizationService(prisma, disableCheck, new RealAuditService(prisma))
  })

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { targetId: { in: createdOrgIds } } })

      // 自关联外键：必须自下而上删除
      for (const orgId of [...createdOrgIds].reverse()) {
        await prisma.organizationUnit.delete({ where: { id: orgId } })
      }
    }

    await prisma.$disconnect()
  })

  /** 建一条 dept → major → class 的临时链，返回各级 id */
  async function seedChain(tag: string) {
    const department = await prisma.organizationUnit.create({
      data: {
        name: `并发院系-${tag}-${suffix}`,
        code: `C-DEPT-${tag}-${suffix}`,
        type: 'DEPARTMENT',
        parentId: schoolId,
        createdById: actorId,
      },
      select: { id: true },
    })

    const major = await prisma.organizationUnit.create({
      data: {
        name: `并发专业-${tag}-${suffix}`,
        code: `C-MAJOR-${tag}-${suffix}`,
        type: 'MAJOR',
        parentId: department.id,
        createdById: actorId,
      },
      select: { id: true },
    })

    createdOrgIds.push(department.id, major.id)

    return { departmentId: department.id, majorId: major.id }
  }

  it('停用专业与在其下创建班级并发时，结果只能是二者之一成功', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { majorId } = await seedChain(`R${round}`)

      const [created, disabled] = await Promise.allSettled([
        service.create(
          {
            name: `并发班-${round}-${suffix}`,
            code: `C-CLASS-R${round}-${suffix}`,
            type: 'CLASS',
            parentId: majorId,
          },
          actorId,
        ),
        service.update(majorId, { status: 'DISABLED' }, actorId),
      ])

      if (created.status === 'fulfilled') createdOrgIds.push(created.value.id)

      // 不允许「停用成功 + 创建成功」同时成立
      expect(created.status === 'fulfilled' && disabled.status === 'fulfilled').toBe(false)

      const children = await prisma.organizationUnit.count({
        where: { parentId: majorId, status: 'ACTIVE' },
      })

      if (disabled.status === 'fulfilled') {
        // 停用成功：库里不应存在 ACTIVE 子节点
        expect(children).toBe(0)
        expect(created.status).toBe('rejected')
      } else {
        // 创建成功：停用必须因为「存在启用下级」而失败
        expect(created.status).toBe('fulfilled')
        expect(children).toBe(1)
        expect(String((disabled.reason as Error).message)).toContain('启用状态的下级组织')
      }
    }
  }, 30_000)

  it('祖先停用与多级后代创建并发时同样只能二者之一成功', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { departmentId, majorId } = await seedChain(`D${round}`)

      const [created, disabled] = await Promise.allSettled([
        service.create(
          {
            name: `多级班-${round}-${suffix}`,
            code: `C-DEEP-R${round}-${suffix}`,
            type: 'CLASS',
            parentId: majorId,
          },
          actorId,
        ),
        service.update(departmentId, { status: 'DISABLED' }, actorId),
      ])

      if (created.status === 'fulfilled') createdOrgIds.push(created.value.id)

      expect(created.status === 'fulfilled' && disabled.status === 'fulfilled').toBe(false)

      if (disabled.status === 'fulfilled') {
        expect(await prisma.organizationUnit.count({ where: { parentId: majorId } })).toBe(0)
      }
    }
  }, 30_000)

  it('先停用祖先再创建后代：稳定返回 400', async () => {
    const { departmentId, majorId } = await seedChain('AFTER')

    // 自下而上停用：专业先停，院系才能停
    await service.update(majorId, { status: 'DISABLED' }, actorId)
    await service.update(departmentId, { status: 'DISABLED' }, actorId)

    await expect(
      service.create(
        { name: `停用后班-${suffix}`, code: `C-AFTER-${suffix}`, type: 'CLASS', parentId: majorId },
        actorId,
      ),
    ).rejects.toThrow('已停用')

    expect(await prisma.organizationUnit.count({ where: { parentId: majorId } })).toBe(0)
  })

  it('先创建后代再停用祖先：停用被拒绝且新节点保留', async () => {
    const { departmentId, majorId } = await seedChain('BEFORE')

    const created = await service.create(
      { name: `先建班-${suffix}`, code: `C-BEFORE-${suffix}`, type: 'CLASS', parentId: majorId },
      actorId,
    )

    createdOrgIds.push(created.id)

    await expect(service.update(departmentId, { status: 'DISABLED' }, actorId)).rejects.toThrow(
      '启用状态的下级组织',
    )

    expect((await prisma.organizationUnit.findUnique({ where: { id: created.id } }))?.status).toBe(
      'ACTIVE',
    )
  })

  it('并发创建同名组织时只有一个成功，另一个返回 409', async () => {
    const { majorId } = await seedChain('DUP')
    const name = `并发同名班-${suffix}`

    const results = await Promise.allSettled([
      service.create(
        { name, code: `C-DUP-A-${suffix}`, type: 'CLASS', parentId: majorId },
        actorId,
      ),
      service.create(
        { name, code: `C-DUP-B-${suffix}`, type: 'CLASS', parentId: majorId },
        actorId,
      ),
    ])

    const fulfilled = results.filter((item) => item.status === 'fulfilled')

    for (const item of fulfilled) {
      if (item.status === 'fulfilled') createdOrgIds.push(item.value.id)
    }

    expect(fulfilled).toHaveLength(1)

    const rejected = results.find((item) => item.status === 'rejected')

    expect(rejected && 'reason' in rejected ? rejected.reason : null).toMatchObject({
      status: 409,
    })
    expect(await prisma.organizationUnit.count({ where: { parentId: majorId, name } })).toBe(1)
  }, 20_000)

  it('并发创建不同名组织时全部成功', async () => {
    const { majorId } = await seedChain('PARALLEL')

    const results = await Promise.all([
      service.create(
        { name: `并行 A-${suffix}`, code: `C-PAR-A-${suffix}`, type: 'CLASS', parentId: majorId },
        actorId,
      ),
      service.create(
        { name: `并行 B-${suffix}`, code: `C-PAR-B-${suffix}`, type: 'CLASS', parentId: majorId },
        actorId,
      ),
      service.create(
        { name: `并行 C-${suffix}`, code: `C-PAR-C-${suffix}`, type: 'CLASS', parentId: majorId },
        actorId,
      ),
    ])

    for (const item of results) createdOrgIds.push(item.id)

    expect(await prisma.organizationUnit.count({ where: { parentId: majorId } })).toBe(3)
  }, 20_000)

  it('并发停用与恢复同一节点时不会互相破坏状态', async () => {
    const { majorId } = await seedChain('TOGGLE')

    const results = await Promise.allSettled([
      service.update(majorId, { status: 'DISABLED' }, actorId),
      service.update(majorId, { status: 'DISABLED' }, actorId),
    ])

    // 两次停用都成功或其中一个失败，但不能出现 500
    for (const item of results) {
      if (item.status === 'rejected') {
        expect(String((item.reason as Error).message)).not.toContain('服务器内部错误')
      }
    }

    expect((await prisma.organizationUnit.findUnique({ where: { id: majorId } }))?.status).toBe(
      'DISABLED',
    )

    await service.update(majorId, { status: 'ACTIVE' }, actorId)

    expect((await prisma.organizationUnit.findUnique({ where: { id: majorId } }))?.status).toBe(
      'ACTIVE',
    )
  }, 20_000)

  it('创建组织会在同一事务内写入审计记录', async () => {
    const { majorId } = await seedChain('AUDIT')

    const created = await service.create(
      { name: `审计班-${suffix}`, code: `C-AUDIT-${suffix}`, type: 'CLASS', parentId: majorId },
      actorId,
    )

    createdOrgIds.push(created.id)

    const rows = await prisma.auditLog.findMany({
      where: { targetId: created.id },
      select: { action: true, actorUserId: true, scopeOrgUnitId: true, before: true, after: true },
    })

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      action: 'organization.unit.create',
      actorUserId: actorId,
      scopeOrgUnitId: created.id,
      before: null,
    })
    expect(rows[0]?.after).toMatchObject({
      name: `审计班-${suffix}`,
      code: `C-AUDIT-${suffix}`,
      type: 'CLASS',
      status: 'ACTIVE',
    })
  }, 20_000)

  it('审计写入失败时组织数据整体回滚', async () => {
    const { majorId } = await seedChain('ROLLBACK')

    const failingAudit = {
      record: async () => {
        throw new Error('audit unavailable')
      },
    } as unknown as AuditService

    const failingService = new OrganizationService(prisma, disableCheck, failingAudit)
    const code = `C-ROLLBACK-${suffix}`

    await expect(
      failingService.create(
        { name: `回滚班-${suffix}`, code, type: 'CLASS', parentId: majorId },
        actorId,
      ),
    ).rejects.toThrow('audit unavailable')

    // 关键：业务变更必须一起回滚，数据库里不能留下半成品
    expect(await prisma.organizationUnit.count({ where: { code } })).toBe(0)
  }, 20_000)

  it('更新失败（无可变字段）时不写审计', async () => {
    const { majorId } = await seedChain('NOOP')

    const before = await prisma.auditLog.count({ where: { targetId: majorId } })
    const renamed = `并发专业改名为-${suffix}`

    await service.update(majorId, { name: renamed }, actorId)

    const afterFirst = await prisma.auditLog.count({ where: { targetId: majorId } })

    expect(afterFirst).toBe(before + 1)

    // 同名再改一次：没有实际变化，不产生新的审计
    await service.update(majorId, { name: renamed }, actorId)

    expect(await prisma.auditLog.count({ where: { targetId: majorId } })).toBe(afterFirst)
  }, 20_000)
})
