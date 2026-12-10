import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { beforeEach, describe, expect, it } from 'vitest'

import type { OrganizationType } from '../../../../generated/prisma/client.js'
import type { PrismaService } from '../../../prisma/prisma.service.js'
import type { AuditService } from '../../audit/audit.service.js'
import { OrganizationDisableCheckService } from './organization-disable-check.service.js'
import { OrganizationService } from './organization.service.js'
import { buildOrganizationTree, type OrganizationRow } from './organization.types.js'

interface FakeRow extends OrganizationRow {
  createdById?: string | null
}

function row(partial: Partial<FakeRow> & Pick<FakeRow, 'id' | 'code' | 'type'>): FakeRow {
  return {
    name: partial.code,
    status: 'ACTIVE',
    sortOrder: 0,
    gradeYear: null,
    parentId: null,
    ...partial,
  }
}

const SCHOOL = row({
  id: 'org-school',
  code: 'SCHOOL',
  type: 'SCHOOL',
  name: '示范大学',
  sortOrder: 0,
})
const DEPARTMENT_CS = row({
  id: 'org-cs',
  code: 'CS',
  type: 'DEPARTMENT',
  name: '计算机学院',
  parentId: SCHOOL.id,
  sortOrder: 1,
})
const DEPARTMENT_ECON = row({
  id: 'org-econ',
  code: 'ECON',
  type: 'DEPARTMENT',
  name: '经济管理学院',
  parentId: SCHOOL.id,
  sortOrder: 2,
})
const MAJOR_SE = row({
  id: 'org-se',
  code: 'SE',
  type: 'MAJOR',
  name: '软件工程',
  parentId: DEPARTMENT_CS.id,
})
const CLASS_SE_1 = row({
  id: 'org-se-1',
  code: 'SE-2401',
  type: 'CLASS',
  name: '软件工程一班',
  parentId: MAJOR_SE.id,
})
const CLASS_SE_2 = row({
  id: 'org-se-2',
  code: 'SE-2402',
  type: 'CLASS',
  name: '软件工程二班',
  parentId: MAJOR_SE.id,
})

/** 按 where 子集过滤；只实现被测代码实际用到的最小语义 */
function matches(candidate: Record<string, unknown>, where: Record<string, unknown> = {}): boolean {
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined) continue

    if (key === 'OR') {
      const clauses = value as Array<Record<string, unknown>>

      if (!clauses.some((clause) => matches(candidate, clause))) return false

      continue
    }

    if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
      const condition = value as Record<string, unknown>
      const actual = candidate[key]

      if ('in' in condition) {
        if (!(condition['in'] as unknown[]).includes(actual)) return false

        continue
      }

      if ('not' in condition) {
        if (actual === condition['not']) return false

        continue
      }

      if ('lte' in condition) {
        if (!(actual instanceof Date) || actual.getTime() > (condition['lte'] as Date).getTime()) {
          return false
        }

        continue
      }

      if ('gt' in condition) {
        if (!(actual instanceof Date) || actual.getTime() <= (condition['gt'] as Date).getTime()) {
          return false
        }

        continue
      }

      // 嵌套关系过滤（如 role: { code, status }）
      if (!matches(actual as Record<string, unknown>, condition)) return false

      continue
    }

    if (candidate[key] !== value) return false
  }

  return true
}

/** 停用检查依赖的外部关系数据 */
interface FakeRelations {
  students?: Array<{ classId: string; enrollmentStatus: string }>
  duties?: Array<Record<string, unknown> & { classId: string }>
  counselors?: Array<Record<string, unknown> & { classId: string }>
  overrides?: Array<Record<string, unknown> & { classId: string }>
  coordinators?: Array<Record<string, unknown>>
}

function createFakePrisma(
  seed: FakeRow[],
  relations: FakeRelations = {},
  hooks: { createError?: unknown } = {},
) {
  const rows = seed.map((item) => ({ ...item }))
  const students = relations.students ?? []
  const duties = relations.duties ?? []
  const counselors = relations.counselors ?? []
  const overrides = relations.overrides ?? []
  const coordinators = relations.coordinators ?? []
  let sequence = seed.length

  const counter = (data: Array<Record<string, unknown>>) => ({
    async count({ where }: { where?: Record<string, unknown> } = {}) {
      return data.filter((candidate) => matches(candidate, where)).length
    },
  })

  const prisma = {
    organizationUnit: {
      async findMany({ where }: { where?: Record<string, unknown> } = {}) {
        return rows.filter((candidate) => matches(candidate, where)).map((item) => ({ ...item }))
      },
      async findFirst({ where }: { where?: Record<string, unknown> } = {}) {
        const found = rows.find((candidate) => matches(candidate, where))

        return found ? { ...found } : null
      },
      async findUnique({ where }: { where: { id?: string; code?: string } }) {
        const found = rows.find((candidate) =>
          where.id ? candidate.id === where.id : candidate.code === where.code,
        )

        return found ? { ...found } : null
      },
      async count({ where }: { where?: Record<string, unknown> } = {}) {
        return rows.filter((candidate) => matches(candidate, where)).length
      },
      async create({ data }: { data: Record<string, unknown> }) {
        // 模拟并发下唯一索引先于应用层检查生效
        if (hooks.createError) throw hooks.createError

        const created: FakeRow = {
          id: `org-created-${++sequence}`,
          name: String(data['name']),
          code: String(data['code']),
          type: data['type'] as OrganizationType,
          status: 'ACTIVE',
          sortOrder: Number(data['sortOrder'] ?? 0),
          gradeYear: (data['gradeYear'] as number | null | undefined) ?? null,
          parentId: (data['parentId'] as string | null | undefined) ?? null,
          createdById: (data['createdById'] as string | null | undefined) ?? null,
        }

        rows.push(created)

        return { ...created }
      },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        const found = rows.find((candidate) => candidate.id === where.id)

        if (!found) throw new Error('record not found')

        Object.assign(found, data)

        return { ...found }
      },
    },
    studentProfile: counter(students),
    teacherClassDuty: counter(duties),
    counselorClassAssignment: counter(counselors),
    coordinatorQualificationOverride: counter(overrides),
    userRole: counter(coordinators),
    $queryRaw: async () => [],
    $transaction: async <T>(
      callback: (tx: unknown) => Promise<T>,
      _options?: unknown,
    ): Promise<T> => callback(prisma),
  }

  return prisma as unknown as PrismaService
}

const TEST_ACTOR_ID = 'actor-1'

/** 审计桩：记录调用参数即可，写库行为由 E2E 验证 */
function createAuditStub() {
  const records: Array<Record<string, unknown>> = []

  return {
    records,
    service: {
      async record(input: Record<string, unknown>) {
        records.push(input)

        return { id: `audit-${records.length}` }
      },
    } as unknown as AuditService,
  }
}

/**
 * 最近一次创建的服务实例
 *
 * 各 describe 都是「先 createService 再调用」，用它承载 update 的操作人参数，
 * 避免在几十处调用点重复写第三个实参。
 */
let activeService: OrganizationService | null = null

function createService(prisma: PrismaService, audit = createAuditStub()): OrganizationService {
  const service = new OrganizationService(
    prisma,
    new OrganizationDisableCheckService(prisma),
    audit.service,
  )

  activeService = service

  return service
}

/** 统一以固定操作人调用 update（审计要求操作人必填） */
function updateOrg(
  id: string,
  input: Parameters<OrganizationService['update']>[1],
): ReturnType<OrganizationService['update']> {
  if (!activeService) throw new Error('测试用例尚未创建 OrganizationService')

  return activeService.update(id, input, TEST_ACTOR_ID)
}

describe('buildOrganizationTree', () => {
  it('按 sortOrder 构建完整的四级组织树', () => {
    const tree = buildOrganizationTree([
      CLASS_SE_2,
      MAJOR_SE,
      DEPARTMENT_ECON,
      SCHOOL,
      CLASS_SE_1,
      DEPARTMENT_CS,
    ])

    expect(tree).toHaveLength(1)
    expect(tree[0]?.code).toBe('SCHOOL')
    expect(tree[0]?.children.map((item) => item.code)).toEqual(['CS', 'ECON'])
    expect(tree[0]?.children[0]?.children[0]?.code).toBe('SE')
    expect(tree[0]?.children[0]?.children[0]?.children.map((item) => item.code)).toEqual([
      'SE-2401',
      'SE-2402',
    ])
  })

  it('停用节点及其整棵子树都不返回', () => {
    const tree = buildOrganizationTree([
      SCHOOL,
      { ...DEPARTMENT_CS, status: 'DISABLED' },
      MAJOR_SE,
      CLASS_SE_1,
      DEPARTMENT_ECON,
    ])

    expect(tree[0]?.children.map((item) => item.code)).toEqual(['ECON'])
  })

  it('includeDisabled 返回完整结构，供管理端修复', () => {
    const tree = buildOrganizationTree(
      [SCHOOL, { ...DEPARTMENT_CS, status: 'DISABLED' }, MAJOR_SE, CLASS_SE_1],
      true,
    )

    expect(tree[0]?.children).toHaveLength(1)
    expect(tree[0]?.children[0]?.status).toBe('DISABLED')
  })

  it('数据范围裁剪后缺失父节点时，子树仍作为根返回（不丢整棵子树）', () => {
    const tree = buildOrganizationTree([DEPARTMENT_CS, MAJOR_SE, CLASS_SE_1], false, true)

    expect(tree).toHaveLength(1)
    expect(tree[0]?.code).toBe('CS')
    expect(tree[0]?.children[0]?.code).toBe('SE')
    expect(tree[0]?.children[0]?.children.map((item) => item.code)).toEqual(['SE-2401'])
  })

  it('循环引用不会导致无限递归，相关节点被丢弃', () => {
    const tree = buildOrganizationTree([
      SCHOOL,
      { ...DEPARTMENT_CS, parentId: 'org-se' },
      { ...MAJOR_SE, parentId: DEPARTMENT_CS.id },
    ])

    expect(tree).toHaveLength(1)
    expect(tree[0]?.children).toEqual([])
  })
})

describe('OrganizationService', () => {
  let prisma: PrismaService
  let service: OrganizationService

  beforeEach(() => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1])
    service = createService(prisma)
  })

  it('在合法父节点下创建班级', async () => {
    const created = await service.create(
      { name: '软件工程二班', code: 'SE-2402', type: 'CLASS', parentId: MAJOR_SE.id },
      'actor-1',
    )

    expect(created.type).toBe('CLASS')
    expect(created.parentId).toBe(MAJOR_SE.id)
    expect(created.status).toBe('ACTIVE')
  })

  it('拒绝跨级挂载：班级直接挂在院系下', async () => {
    await expect(
      service.create(
        { name: '非法班级', code: 'SE-X', type: 'CLASS', parentId: DEPARTMENT_CS.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('拒绝把院系挂在专业下', async () => {
    await expect(
      service.create(
        { name: '非法院系', code: 'CS-X', type: 'DEPARTMENT', parentId: MAJOR_SE.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('拒绝在已停用的父节点下创建子节点', async () => {
    prisma = createFakePrisma([SCHOOL, { ...DEPARTMENT_CS, status: 'DISABLED' }, MAJOR_SE])
    service = createService(prisma)

    await expect(
      service.create(
        { name: '新专业', code: 'CS-NEW', type: 'MAJOR', parentId: DEPARTMENT_CS.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('拒绝创建第二个学校根节点', async () => {
    await expect(
      service.create({ name: '另一所学校', code: 'SCHOOL-2', type: 'SCHOOL' }, 'actor-1'),
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it('拒绝重复的组织编码', async () => {
    await expect(
      service.create(
        { name: '重复编码', code: 'CS', type: 'DEPARTMENT', parentId: SCHOOL.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it('拒绝把最后一个启用的学校停用', async () => {
    await expect(updateOrg(SCHOOL.id, { status: 'DISABLED' })).rejects.toBeInstanceOf(
      BadRequestException,
    )
  })

  it('父节点停用时不能启用子节点', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      { ...DEPARTMENT_CS, status: 'DISABLED' },
      { ...MAJOR_SE, status: 'DISABLED' },
    ])
    service = createService(prisma)

    await expect(updateOrg(MAJOR_SE.id, { status: 'ACTIVE' })).rejects.toBeInstanceOf(
      BadRequestException,
    )
  })

  it('不存在的节点更新时返回 404', async () => {
    await expect(updateOrg('org-missing', { name: 'x' })).rejects.toBeInstanceOf(NotFoundException)
  })

  it('计算祖先链与后代范围', async () => {
    expect(await service.getAncestorIds(CLASS_SE_1.id)).toEqual([
      MAJOR_SE.id,
      DEPARTMENT_CS.id,
      SCHOOL.id,
    ])
    expect((await service.getSubtreeIds(DEPARTMENT_CS.id)).toSorted()).toEqual(
      [DEPARTMENT_CS.id, MAJOR_SE.id, CLASS_SE_1.id].toSorted(),
    )
    expect(await service.isWithinScope(CLASS_SE_1.id, DEPARTMENT_CS.id)).toBe(true)
    expect(await service.isWithinScope(DEPARTMENT_ECON.id, DEPARTMENT_CS.id)).toBe(false)
  })

  it('停用节点不能作为角色分配范围', async () => {
    prisma = createFakePrisma([SCHOOL, { ...DEPARTMENT_CS, status: 'DISABLED' }])
    service = createService(prisma)

    await expect(service.assertActive(DEPARTMENT_CS.id)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('子树计算排除停用节点及其下级', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      DEPARTMENT_CS,
      MAJOR_SE,
      { ...CLASS_SE_1, status: 'DISABLED' },
    ])
    service = createService(prisma)

    const ids = await service.getSubtreeIds(DEPARTMENT_CS.id)

    expect(ids).toContain(MAJOR_SE.id)
    expect(ids).not.toContain(CLASS_SE_1.id)
  })

  it('授权根节点停用时子树为空（失败关闭）', async () => {
    prisma = createFakePrisma([SCHOOL, { ...DEPARTMENT_CS, status: 'DISABLED' }, MAJOR_SE])
    service = createService(prisma)

    expect(await service.getSubtreeIds(DEPARTMENT_CS.id)).toEqual([])
    expect(await service.isPathActive(MAJOR_SE.id)).toBe(false)
  })

  it('任意祖先停用时下级授权范围为空', async () => {
    prisma = createFakePrisma([
      { ...SCHOOL, status: 'DISABLED' },
      DEPARTMENT_CS,
      MAJOR_SE,
      CLASS_SE_1,
    ])
    service = createService(prisma)

    expect(await service.getSubtreeIds(DEPARTMENT_CS.id)).toEqual([])
    expect(await service.getSubtreeIds(CLASS_SE_1.id)).toEqual([])
    expect(await service.isPathActive(SCHOOL.id)).toBe(false)
  })

  it('管理范围包含停用节点本身，但不穿透到其后代', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      { ...DEPARTMENT_CS, status: 'DISABLED' },
      MAJOR_SE,
      CLASS_SE_1,
    ])
    service = createService(prisma)

    const manageable = await service.getManageableSubtreeIds(SCHOOL.id)

    expect(manageable).toContain(DEPARTMENT_CS.id)
    expect(manageable).not.toContain(MAJOR_SE.id)
    expect(manageable).not.toContain(CLASS_SE_1.id)
    // 读取范围则连停用节点本身都不包含
    expect(await service.getSubtreeIds(SCHOOL.id)).not.toContain(DEPARTMENT_CS.id)
  })

  it('恢复 ACTIVE 后同一分配自动恢复授权范围（不修改分配数据）', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      DEPARTMENT_CS,
      MAJOR_SE,
      { ...CLASS_SE_1, status: 'DISABLED' },
    ])
    service = createService(prisma)

    expect(await service.getSubtreeIds(DEPARTMENT_CS.id)).not.toContain(CLASS_SE_1.id)

    await updateOrg(CLASS_SE_1.id, { status: 'ACTIVE' })

    expect(await service.getSubtreeIds(DEPARTMENT_CS.id)).toContain(CLASS_SE_1.id)
  })
})

describe('OrganizationService 班级入学年份 gradeYear', () => {
  let prisma: PrismaService
  let service: OrganizationService

  // 名称随编码变化：同级重名现在会被拒绝，测试数据必须保持互不相同
  const createClass = (gradeYear?: number | null, code = 'SE-2402') =>
    service.create(
      {
        name: `测试班级 ${code}`,
        code,
        type: 'CLASS',
        parentId: MAJOR_SE.id,
        ...(gradeYear === undefined ? {} : { gradeYear }),
      },
      'actor-1',
    )

  beforeEach(() => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1])
    service = createService(prisma)
  })

  it('创建班级时可以不传 gradeYear，落库为 NULL', async () => {
    const created = await createClass()

    expect(created.gradeYear).toBeNull()
  })

  it('创建班级时传入合法年份会被保存', async () => {
    const created = await createClass(2024)

    expect(created.gradeYear).toBe(2024)
  })

  it('创建班级时显式传 null 保持为空', async () => {
    const created = await createClass(null)

    expect(created.gradeYear).toBeNull()
  })

  it('创建班级时接受 2000 与 2100 边界值', async () => {
    expect((await createClass(2000, 'SE-2403')).gradeYear).toBe(2000)
    expect((await createClass(2100, 'SE-2404')).gradeYear).toBe(2100)
  })

  it('创建班级时拒绝小于 2000 的年份', async () => {
    await expect(createClass(1999)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('创建班级时拒绝大于 2100 的年份', async () => {
    await expect(createClass(2101)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('创建班级时拒绝小数年份', async () => {
    await expect(createClass(2023.5)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('创建院系时传 gradeYear 被拒绝', async () => {
    await expect(
      service.create(
        {
          name: '新院系',
          code: 'CS-NEW',
          type: 'DEPARTMENT',
          parentId: SCHOOL.id,
          gradeYear: 2023,
        },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('创建专业时传 gradeYear 被拒绝', async () => {
    await expect(
      service.create(
        {
          name: '新专业',
          code: 'SE-NEW',
          type: 'MAJOR',
          parentId: DEPARTMENT_CS.id,
          gradeYear: 2023,
        },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('更新班级年份生效', async () => {
    const created = await createClass(2023)

    const updated = await updateOrg(created.id, { gradeYear: 2025 })

    expect(updated.gradeYear).toBe(2025)
  })

  it('把班级年份清空为 null', async () => {
    const created = await createClass(2023)

    const updated = await updateOrg(created.id, { gradeYear: null })

    expect(updated.gradeYear).toBeNull()
  })

  it('非班级节点更新时传 gradeYear 被拒绝', async () => {
    await expect(updateOrg(MAJOR_SE.id, { gradeYear: 2023 })).rejects.toBeInstanceOf(
      BadRequestException,
    )
    await expect(updateOrg(DEPARTMENT_CS.id, { gradeYear: 2023 })).rejects.toBeInstanceOf(
      BadRequestException,
    )
  })

  it('非班级节点即使传 null 也视为传入了该字段', async () => {
    await expect(updateOrg(MAJOR_SE.id, { gradeYear: null })).rejects.toBeInstanceOf(
      BadRequestException,
    )
    await expect(
      service.create(
        {
          name: '新专业',
          code: 'SE-NULL',
          type: 'MAJOR',
          parentId: DEPARTMENT_CS.id,
          gradeYear: null,
        },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('更新时未传 gradeYear 则保留原值', async () => {
    const created = await createClass(2023)

    const updated = await updateOrg(created.id, { name: '软件工程二班（新）' })

    expect(updated.name).toBe('软件工程二班（新）')
    expect(updated.gradeYear).toBe(2023)
  })

  it('更新班级年份同样校验范围', async () => {
    await expect(updateOrg(CLASS_SE_1.id, { gradeYear: 1999 })).rejects.toBeInstanceOf(
      BadRequestException,
    )
    await expect(updateOrg(CLASS_SE_1.id, { gradeYear: 2023.5 })).rejects.toBeInstanceOf(
      BadRequestException,
    )
  })

  it('组织树节点返回 gradeYear，非班级恒为 null', async () => {
    await createClass(2024)

    const tree = await service.getTreeInScope({ kind: 'ALL' }, true)
    const major = tree[0]?.children[0]?.children[0]

    expect(major?.gradeYear).toBeNull()
    expect(major?.children.map((item) => item.gradeYear)).toEqual([null, 2024])
  })

  it('库中非班级节点的脏 gradeYear 不会对外返回', async () => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, { ...MAJOR_SE, gradeYear: 2023 }, CLASS_SE_1])
    service = createService(prisma)

    expect((await service.findById(MAJOR_SE.id)).gradeYear).toBeNull()

    const tree = await service.getTreeInScope({ kind: 'ALL' }, true)

    expect(tree[0]?.children[0]?.children[0]?.gradeYear).toBeNull()
  })
})

describe('OrganizationService 同级名称唯一性', () => {
  let prisma: PrismaService
  let service: OrganizationService

  beforeEach(() => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1])
    service = createService(prisma)
  })

  it('同一父节点下创建同名组织返回 409', async () => {
    await expect(
      service.create(
        { name: CLASS_SE_1.name, code: 'SE-2409', type: 'CLASS', parentId: MAJOR_SE.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it('不同父节点下创建同名组织成功', async () => {
    const sibling = await service.create(
      { name: '同名专业', code: 'CS-2401', type: 'MAJOR', parentId: DEPARTMENT_CS.id },
      'actor-1',
    )

    const other = await service.create(
      { name: '同名专业', code: 'ECON-2401', type: 'MAJOR', parentId: DEPARTMENT_ECON.id },
      'actor-1',
    )

    expect(sibling.name).toBe('同名专业')
    expect(other.name).toBe('同名专业')
  })

  it('已停用的同级组织同样参与唯一性校验', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      DEPARTMENT_CS,
      MAJOR_SE,
      { ...CLASS_SE_1, status: 'DISABLED' },
    ])
    service = createService(prisma)

    await expect(
      service.create(
        { name: CLASS_SE_1.name, code: 'SE-2410', type: 'CLASS', parentId: MAJOR_SE.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it('名称前后空格 trim 后重名同样被拒绝', async () => {
    await expect(
      service.create(
        { name: `  ${CLASS_SE_1.name}  `, code: 'SE-2411', type: 'CLASS', parentId: MAJOR_SE.id },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it('更新名称时排除自身（原名保存不冲突）', async () => {
    const updated = await updateOrg(CLASS_SE_1.id, { name: CLASS_SE_1.name })

    expect(updated.name).toBe(CLASS_SE_1.name)
  })

  it('修改名称为其他已存在的同级名称返回 409', async () => {
    await service.create(
      { name: '软件工程三班', code: 'SE-2403', type: 'CLASS', parentId: MAJOR_SE.id },
      'actor-1',
    )

    await expect(updateOrg(CLASS_SE_1.id, { name: '软件工程三班' })).rejects.toBeInstanceOf(
      ConflictException,
    )
  })

  it('并发创建同名组织时 P2002 转换为 409（索引名可识别）', async () => {
    prisma = createFakePrisma(
      [SCHOOL, DEPARTMENT_CS, MAJOR_SE, CLASS_SE_1],
      {},
      {
        createError: Object.assign(new Error('duplicate'), {
          code: 'P2002',
          meta: { target: 'uk_organization_units_parent_name' },
        }),
      },
    )
    service = createService(prisma)

    const error = await service
      .create(
        { name: '并发同名班', code: 'SE-RACE', type: 'CLASS', parentId: MAJOR_SE.id },
        'actor-1',
      )
      .then(() => null)
      .catch((caught: unknown) => caught as ConflictException)

    expect(error).toBeInstanceOf(ConflictException)
    expect(error?.getResponse()).toMatchObject({ message: '同一上级组织下已存在相同名称' })
  })

  it('P2002 未提供冲突目标时按库中数据判断为同级重名', async () => {
    prisma = createFakePrisma(
      [SCHOOL, DEPARTMENT_CS, MAJOR_SE, CLASS_SE_1],
      {},
      {
        createError: Object.assign(new Error('duplicate'), { code: 'P2002' }),
      },
    )
    service = createService(prisma)

    const error = await service
      .create(
        { name: CLASS_SE_1.name, code: 'SE-RACE-2', type: 'CLASS', parentId: MAJOR_SE.id },
        'actor-1',
      )
      .then(() => null)
      .catch((caught: unknown) => caught as ConflictException)

    expect(error?.getResponse()).toMatchObject({ message: '同一上级组织下已存在相同名称' })
  })
})

describe('OrganizationService 停用前置检查', () => {
  let prisma: PrismaService
  let service: OrganizationService

  const seed = () => [SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1, CLASS_SE_2]

  const disable = (id: string) =>
    updateOrg(id, { status: 'DISABLED' }).catch((caught: unknown) => caught)

  beforeEach(() => {
    prisma = createFakePrisma(seed())
    service = createService(prisma)
  })

  it('存在 ACTIVE 直接子组织时禁止停用', async () => {
    const error = (await disable(MAJOR_SE.id)) as ConflictException

    expect(error).toBeInstanceOf(ConflictException)
    expect(error.getStatus()).toBe(409)
    expect(error.getResponse()).toMatchObject({
      data: { reason: 'ACTIVE_DESCENDANTS', activeDescendants: 2 },
    })
  })

  it('存在 ACTIVE 多级后代时同样禁止停用', async () => {
    const error = (await disable(DEPARTMENT_CS.id)) as ConflictException

    expect(error.getResponse()).toMatchObject({
      data: { reason: 'ACTIVE_DESCENDANTS', activeDescendants: 3 },
    })
  })

  it('后代全部停用且没有在读学生时停用成功', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      DEPARTMENT_CS,
      DEPARTMENT_ECON,
      MAJOR_SE,
      { ...CLASS_SE_1, status: 'DISABLED' },
      { ...CLASS_SE_2, status: 'DISABLED' },
    ])
    service = createService(prisma)

    const updated = await updateOrg(MAJOR_SE.id, { status: 'DISABLED' })

    expect(updated.status).toBe('DISABLED')
    expect(updated.warnings).toBeUndefined()
  })

  it('班级存在 ACTIVE 学生时禁止停用', async () => {
    prisma = createFakePrisma(seed(), {
      students: [{ classId: CLASS_SE_1.id, enrollmentStatus: 'ACTIVE' }],
    })
    service = createService(prisma)

    const error = (await disable(CLASS_SE_1.id)) as ConflictException

    expect(error.getResponse()).toMatchObject({
      data: { reason: 'STUDENTS_IN_CLASSES', activeStudents: 1, suspendedStudents: 0 },
    })
  })

  it('班级存在 SUSPENDED 学生时禁止停用', async () => {
    prisma = createFakePrisma(seed(), {
      students: [{ classId: CLASS_SE_1.id, enrollmentStatus: 'SUSPENDED' }],
    })
    service = createService(prisma)

    const error = (await disable(CLASS_SE_1.id)) as ConflictException

    expect(error.getResponse()).toMatchObject({
      data: { reason: 'STUDENTS_IN_CLASSES', activeStudents: 0, suspendedStudents: 1 },
    })
  })

  it('已毕业与已退学学生不阻止停用', async () => {
    prisma = createFakePrisma(seed(), {
      students: [
        { classId: CLASS_SE_1.id, enrollmentStatus: 'GRADUATED' },
        { classId: CLASS_SE_1.id, enrollmentStatus: 'WITHDRAWN' },
      ],
    })
    service = createService(prisma)

    expect((await updateOrg(CLASS_SE_1.id, { status: 'DISABLED' })).status).toBe('DISABLED')
  })

  it('停用失败时不修改数据库状态', async () => {
    prisma = createFakePrisma(seed(), {
      students: [{ classId: CLASS_SE_1.id, enrollmentStatus: 'ACTIVE' }],
    })
    service = createService(prisma)

    const before = await service.findById(CLASS_SE_1.id)

    await disable(CLASS_SE_1.id)

    expect((await service.findById(CLASS_SE_1.id)).status).toBe(before.status)
  })

  it('存在有效班主任任职时允许停用并返回警告，且不撤销记录', async () => {
    const duty = {
      classId: CLASS_SE_1.id,
      revokedAt: null,
      validFrom: new Date('2020-01-01T00:00:00.000Z'),
      validUntil: null,
    }
    prisma = createFakePrisma(seed(), { duties: [duty] })
    service = createService(prisma)

    const updated = await updateOrg(CLASS_SE_1.id, { status: 'DISABLED' })

    expect(updated.warnings).toEqual([
      { code: 'TEACHER_CLASS_DUTY', label: '有效班主任任职', count: 1 },
    ])
    // 历史记录仍在
    expect(await prisma.teacherClassDuty.count({ where: { classId: CLASS_SE_1.id } })).toBe(1)
  })

  it('存在有效辅导员分配时返回警告', async () => {
    prisma = createFakePrisma(seed(), {
      counselors: [
        {
          classId: CLASS_SE_1.id,
          revokedAt: null,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validUntil: null,
        },
      ],
    })
    service = createService(prisma)

    const updated = await updateOrg(CLASS_SE_1.id, { status: 'DISABLED' })

    expect(updated.warnings).toEqual([
      { code: 'COUNSELOR_ASSIGNMENT', label: '有效辅导员分配', count: 1 },
    ])
  })

  it('存在有效协管员授权时返回警告', async () => {
    prisma = createFakePrisma(seed(), {
      coordinators: [
        {
          scopeOrgUnitId: CLASS_SE_1.id,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validUntil: null,
          role: { code: 'CLASS_COORDINATOR', status: 'ACTIVE' },
        },
        {
          scopeOrgUnitId: CLASS_SE_1.id,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validUntil: null,
          role: { code: 'TEACHER', status: 'ACTIVE' },
        },
      ],
    })
    service = createService(prisma)

    const updated = await updateOrg(CLASS_SE_1.id, { status: 'DISABLED' })

    expect(updated.warnings).toEqual([
      { code: 'CLASS_COORDINATOR', label: '有效协管员授权', count: 1 },
    ])
  })

  it('已撤销或已过期的关系不计入警告', async () => {
    prisma = createFakePrisma(seed(), {
      duties: [
        {
          classId: CLASS_SE_1.id,
          revokedAt: new Date('2024-01-01T00:00:00.000Z'),
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validUntil: null,
        },
        {
          classId: CLASS_SE_1.id,
          revokedAt: null,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validUntil: new Date('2021-01-01T00:00:00.000Z'),
        },
        {
          classId: CLASS_SE_1.id,
          revokedAt: null,
          validFrom: new Date('2999-01-01T00:00:00.000Z'),
          validUntil: null,
        },
      ],
    })
    service = createService(prisma)

    const updated = await updateOrg(CLASS_SE_1.id, { status: 'DISABLED' })

    expect(updated.warnings).toBeUndefined()
  })

  it('警告统计覆盖整个子树', async () => {
    prisma = createFakePrisma(
      [
        SCHOOL,
        DEPARTMENT_CS,
        MAJOR_SE,
        { ...CLASS_SE_1, status: 'DISABLED' },
        { ...CLASS_SE_2, status: 'DISABLED' },
      ],
      {
        duties: [
          {
            classId: CLASS_SE_1.id,
            revokedAt: null,
            validFrom: new Date('2020-01-01T00:00:00.000Z'),
            validUntil: null,
          },
          {
            classId: CLASS_SE_2.id,
            revokedAt: null,
            validFrom: new Date('2020-01-01T00:00:00.000Z'),
            validUntil: null,
          },
        ],
      },
    )
    service = createService(prisma)

    const updated = await updateOrg(MAJOR_SE.id, { status: 'DISABLED' })

    expect(updated.warnings).toEqual([
      { code: 'TEACHER_CLASS_DUTY', label: '有效班主任任职', count: 2 },
    ])
  })
})

describe('OrganizationService 完整祖先链校验', () => {
  let prisma: PrismaService
  let service: OrganizationService

  beforeEach(() => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1])
    service = createService(prisma)
  })

  it('祖先链全部 ACTIVE 时允许创建下级', async () => {
    const created = await service.create(
      { name: '软件工程二班', code: 'SE-2402', type: 'CLASS', parentId: MAJOR_SE.id },
      TEST_ACTOR_ID,
    )

    expect(created.parentId).toBe(MAJOR_SE.id)
  })

  it('院系停用、专业仍 ACTIVE 时不允许在其下创建班级', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      { ...DEPARTMENT_CS, status: 'DISABLED' },
      MAJOR_SE,
      CLASS_SE_1,
    ])
    service = createService(prisma)

    await expect(
      service.create(
        { name: '软件工程三班', code: 'SE-2403', type: 'CLASS', parentId: MAJOR_SE.id },
        TEST_ACTOR_ID,
      ),
    ).rejects.toThrow('上级组织「计算机学院」已停用')

    expect(await prisma.organizationUnit.count({ where: { code: 'SE-2403' } })).toBe(0)
  })

  it('学校停用时不允许创建院系', async () => {
    prisma = createFakePrisma([
      { ...SCHOOL, status: 'DISABLED' },
      DEPARTMENT_CS,
      MAJOR_SE,
      CLASS_SE_1,
    ])
    service = createService(prisma)

    await expect(
      service.create(
        { name: '新学院', code: 'NEW-DEPT', type: 'DEPARTMENT', parentId: SCHOOL.id },
        TEST_ACTOR_ID,
      ),
    ).rejects.toThrow('上级组织「示范大学」已停用')
  })

  it('层级被跳级破坏时创建被拒绝', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      DEPARTMENT_CS,
      // 专业直接挂在学校的非法数据
      row({
        id: 'org-bad-major',
        code: 'BAD',
        type: 'MAJOR',
        name: '非法专业',
        parentId: SCHOOL.id,
      }),
    ])
    service = createService(prisma)

    await expect(
      service.create(
        { name: '非法班级', code: 'BAD-CLASS', type: 'CLASS', parentId: 'org-bad-major' },
        TEST_ACTOR_ID,
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('停用祖先存在时不允许恢复后代', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      { ...DEPARTMENT_CS, status: 'DISABLED' },
      { ...MAJOR_SE, status: 'DISABLED' },
      CLASS_SE_1,
    ])
    service = createService(prisma)

    await expect(updateOrg(MAJOR_SE.id, { status: 'ACTIVE' })).rejects.toThrow(
      '上级组织「计算机学院」已停用',
    )

    expect((await prisma.organizationUnit.findUnique({ where: { id: MAJOR_SE.id } }))?.status).toBe(
      'DISABLED',
    )
  })

  it('祖先链全部 ACTIVE 时允许恢复后代', async () => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, { ...MAJOR_SE, status: 'DISABLED' }])
    service = createService(prisma)

    const updated = await updateOrg(MAJOR_SE.id, { status: 'ACTIVE' })

    expect(updated.status).toBe('ACTIVE')
  })
})

describe('OrganizationService 组织树范围', () => {
  let prisma: PrismaService
  let service: OrganizationService

  beforeEach(() => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1])
    service = createService(prisma)
  })

  it('ALL 读取全量组织树', async () => {
    const tree = await service.getTreeInScope({ kind: 'ALL' })

    expect(tree).toHaveLength(1)
    expect(tree[0]?.children.map((item) => item.code)).toEqual(['CS', 'ECON'])
  })

  it('SUBTREE 只读取授权节点，并保留可见层级', async () => {
    const tree = await service.getTreeInScope({
      kind: 'SUBTREE',
      orgUnitIds: [MAJOR_SE.id, CLASS_SE_1.id],
    })

    expect(tree).toHaveLength(1)
    expect(tree[0]?.code).toBe('SE')
    expect(tree[0]?.children.map((item) => item.code)).toEqual(['SE-2401'])
  })

  it('SUBTREE 不包含兄弟院系', async () => {
    const tree = await service.getTreeInScope({
      kind: 'SUBTREE',
      orgUnitIds: [DEPARTMENT_CS.id, MAJOR_SE.id, CLASS_SE_1.id],
    })

    expect(tree[0]?.children.map((item) => item.code)).toEqual(['SE'])
  })

  it('空 SUBTREE 返回空结果，不退化为全量', async () => {
    expect(await service.getTreeInScope({ kind: 'SUBTREE', orgUnitIds: [] })).toEqual([])
  })
})

describe('OrganizationService 组织操作审计', () => {
  let prisma: PrismaService
  let audit: ReturnType<typeof createAuditStub>
  let service: OrganizationService

  const lastRecord = () => audit.records.at(-1) as Record<string, unknown>

  beforeEach(() => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, DEPARTMENT_ECON, MAJOR_SE, CLASS_SE_1])
    audit = createAuditStub()
    service = createService(prisma, audit)
  })

  it('创建组织写入一条 create 审计，操作人为当前用户', async () => {
    const created = await service.create(
      { name: '软件工程二班', code: 'SE-2402', type: 'CLASS', parentId: MAJOR_SE.id },
      TEST_ACTOR_ID,
    )

    expect(audit.records).toHaveLength(1)
    expect(lastRecord()).toMatchObject({
      action: 'organization.unit.create',
      targetType: 'ORGANIZATION_UNIT',
      targetId: created.id,
      scopeOrgUnitId: created.id,
      actor: { type: 'USER', userId: TEST_ACTOR_ID },
      after: { name: '软件工程二班', code: 'SE-2402', type: 'CLASS', parentId: MAJOR_SE.id },
    })
    expect(lastRecord()['before']).toBeUndefined()
  })

  it('修改名称只记录名称的 before / after', async () => {
    await updateOrg(CLASS_SE_1.id, { name: '软件工程一班（新）' })

    expect(lastRecord()).toMatchObject({
      action: 'organization.unit.update',
      before: { name: CLASS_SE_1.name },
      after: { name: '软件工程一班（新）' },
    })
  })

  it('修改排序记录排序的 before / after', async () => {
    await updateOrg(CLASS_SE_1.id, { sortOrder: 9 })

    expect(lastRecord()).toMatchObject({
      action: 'organization.unit.update',
      before: { sortOrder: 0 },
      after: { sortOrder: 9 },
    })
  })

  it('设置与清空 gradeYear 都有正确记录', async () => {
    await updateOrg(CLASS_SE_1.id, { gradeYear: 2023 })

    expect(lastRecord()).toMatchObject({
      before: { gradeYear: null },
      after: { gradeYear: 2023 },
    })

    await updateOrg(CLASS_SE_1.id, { gradeYear: null })

    expect(lastRecord()).toMatchObject({
      before: { gradeYear: 2023 },
      after: { gradeYear: null },
    })
  })

  it('停用记录状态变更、原因与保留关系摘要', async () => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, MAJOR_SE, CLASS_SE_1], {
      duties: [
        {
          classId: CLASS_SE_1.id,
          revokedAt: null,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validUntil: null,
        },
      ],
    })
    audit = createAuditStub()
    service = createService(prisma, audit)

    await updateOrg(CLASS_SE_1.id, { status: 'DISABLED', reason: '班级撤销' })

    expect(lastRecord()).toMatchObject({
      action: 'organization.unit.disable',
      reason: '班级撤销',
      before: { status: 'ACTIVE' },
      after: { status: 'DISABLED', retained: { TEACHER_CLASS_DUTY: 1 } },
    })
  })

  it('重复停用已停用节点不产生虚假记录', async () => {
    prisma = createFakePrisma([
      SCHOOL,
      DEPARTMENT_CS,
      MAJOR_SE,
      { ...CLASS_SE_1, status: 'DISABLED' },
    ])
    audit = createAuditStub()
    service = createService(prisma, audit)

    await updateOrg(CLASS_SE_1.id, { status: 'DISABLED' })

    expect(audit.records).toHaveLength(0)
  })

  it('启用记录状态变更', async () => {
    prisma = createFakePrisma([SCHOOL, DEPARTMENT_CS, { ...MAJOR_SE, status: 'DISABLED' }])
    audit = createAuditStub()
    service = createService(prisma, audit)

    await updateOrg(MAJOR_SE.id, { status: 'ACTIVE' })

    expect(lastRecord()).toMatchObject({
      action: 'organization.unit.enable',
      before: { status: 'DISABLED' },
      after: { status: 'ACTIVE' },
    })
  })

  it('没有实际变化时不写库也不写审计', async () => {
    const updated = await updateOrg(CLASS_SE_1.id, {
      name: CLASS_SE_1.name,
      sortOrder: CLASS_SE_1.sortOrder,
    })

    expect(updated.name).toBe(CLASS_SE_1.name)
    expect(audit.records).toHaveLength(0)
  })

  it('审计写入失败时业务操作失败（同一事务）', async () => {
    const failing: AuditService = {
      record: async () => {
        throw new Error('audit unavailable')
      },
    } as unknown as AuditService

    service = createService(prisma, { records: [], service: failing } as unknown as ReturnType<
      typeof createAuditStub
    >)

    await expect(
      service.create(
        { name: '审计失败班', code: 'AUDIT-FAIL', type: 'CLASS', parentId: MAJOR_SE.id },
        TEST_ACTOR_ID,
      ),
    ).rejects.toThrow('audit unavailable')
  })
})
