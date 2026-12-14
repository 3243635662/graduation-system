import type { AuditJsonValue } from '@graduation/shared'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import type {
  OrganizationStatus,
  OrganizationType,
  Prisma,
} from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { AuditService } from '../../audit/audit.service.js'
import { OrganizationDisableCheckService } from './organization-disable-check.service.js'
import {
  EXPECTED_ANCESTOR_TYPES,
  MAX_ORGANIZATION_DEPTH,
  ORGANIZATION_PARENT_TYPE,
  buildOrganizationTree,
  normalizeGradeYear,
  type CreateOrganizationInput,
  type OrganizationDisableWarning,
  type OrganizationRow,
  type OrganizationTreeNode,
  type OrganizationTreeScope,
  type OrganizationUpdateResult,
  type UpdateOrganizationInput,
} from './organization.types.js'

const ORGANIZATION_SELECT = {
  id: true,
  name: true,
  code: true,
  type: true,
  status: true,
  sortOrder: true,
  gradeYear: true,
  parentId: true,
} as const

/** 班级入学年份（届别）的合法范围，含边界 */
const GRADE_YEAR_MIN = 2000
const GRADE_YEAR_MAX = 2100

/** 组织类型的中文名称，仅用于错误信息 */
const TYPE_LABEL: Record<OrganizationType, string> = {
  SCHOOL: '学校',
  DEPARTMENT: '院系',
  MAJOR: '专业',
  CLASS: '班级',
}

/**
 * 入学年份写入前的最终校验
 *
 * 不能只依赖 Zod：Service 也可能被其他服务或脚本直接调用，
 * 因此这里按「数据库中的真实节点类型」再判断一次。
 */
function assertGradeYearWritable(
  type: OrganizationType,
  gradeYear: number | null | undefined,
): void {
  if (gradeYear === undefined) return

  if (type !== 'CLASS') {
    throw new BadRequestException('只有班级节点可以设置入学年份')
  }

  if (gradeYear === null) return

  if (!Number.isInteger(gradeYear) || gradeYear < GRADE_YEAR_MIN || gradeYear > GRADE_YEAR_MAX) {
    throw new BadRequestException(`入学年份必须是 ${GRADE_YEAR_MIN}-${GRADE_YEAR_MAX} 之间的整数`)
  }
}

function readErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return ''

  const code = error.code

  return typeof code === 'string' ? code : ''
}

function isUniqueConstraintError(error: unknown): boolean {
  return readErrorCode(error) === 'P2002'
}

/**
 * 事务写冲突 / 死锁
 *
 * Prisma 把 InnoDB 死锁映射为 P2034；不同驱动也可能直接暴露 MySQL 错误码。
 * 这类失败是「重试即可」的竞争，不应变成 500。
 */
function isWriteConflictError(error: unknown): boolean {
  const code = readErrorCode(error)

  return code === 'P2034' || code === '1213' || code === '1205'
}

/** 同级重名的统一错误文案（应用层校验与唯一索引冲突共用） */
const DUPLICATE_NAME_MESSAGE = '同一上级组织下已存在相同名称'

/** 从 Prisma P2002 中读取冲突目标（不同驱动可能是字符串或字段数组） */
function readConflictTarget(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('meta' in error)) return ''

  const meta = error.meta

  if (typeof meta !== 'object' || meta === null || !('target' in meta)) return ''

  const target = meta.target

  if (typeof target === 'string') return target

  if (Array.isArray(target)) return target.filter((item) => typeof item === 'string').join(',')

  return ''
}

/**
 * 组织写事务的隔离级别
 *
 * 必须是 READ COMMITTED：
 * 1. 加锁之后再读到的状态必须是最新已提交值，不能是事务开始时的快照
 *    （REPEATABLE READ 下普通 SELECT 会一直读到旧快照，停用检查会漏掉刚提交的后代）；
 * 2. 与祖先链上的 `FOR UPDATE` 行锁配合，形成「先锁链、再校验、后写入」的顺序。
 */
const ORGANIZATION_WRITE_TX = {
  isolationLevel: 'ReadCommitted' as const,
  maxWait: 10_000,
  timeout: 20_000,
}

/**
 * 锁定组织行（必须在 interactive transaction 内调用）
 *
 * 调用方按「根 → 叶」顺序传入 id；同一事务内加锁顺序固定，
 * 与其他组织写事务（同样从根开始）保持一致，避免死锁。
 */
async function lockOrganizationRows(
  tx: Prisma.TransactionClient,
  idsRootFirst: string[],
): Promise<void> {
  const seen = new Set<string>()

  for (const id of idsRootFirst) {
    if (seen.has(id)) continue

    seen.add(id)
    // 参数化查询：id 来自数据库链路，不允许任何字符串拼接
    await tx.$queryRaw`SELECT id FROM organization_units WHERE id = ${id} FOR UPDATE`
  }
}

/** 祖先链上一行的最小状态；用于状态校验与错误提示 */
interface OrganizationChainRow {
  id: string
  name: string
  type: OrganizationType
  status: OrganizationStatus
  parentId: string | null
}

/** 更新时可写入的字段集合 */
interface OrganizationUpdateData {
  name?: string
  sortOrder?: number
  status?: OrganizationStatus
  gradeYear?: number | null
}

/**
 * 组织树服务
 *
 * 设计约束：
 * 1. 只使用 parentId 邻接表，不引入闭包表。
 * 2. 层级由 type 决定：SCHOOL → DEPARTMENT → MAJOR → CLASS，禁止跨级或反向挂载。
 * 3. 单学校系统只允许一个 SCHOOL 根节点。
 * 4. 不提供删除能力：停用即可，避免误删仍被角色分配引用的节点。
 * 5. 组织归属不等于角色：本服务不判断任何 RBAC 权限，授权由 Phase 3 的
 *    OrganizationScopeService 基于调用者角色分配完成。
 */
@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly disableCheck: OrganizationDisableCheckService,
    private readonly audit: AuditService,
  ) {}

  /**
   * 组织树读取（范围必须显式声明）
   *
   * 没有可选的 allowedIds：调用方必须传入 ALL 或 SUBTREE。
   * SUBTREE 的范围会真正下推到 SQL；空集合返回空结果，绝不退化为全量。
   */
  async getTreeInScope(
    scope: OrganizationTreeScope,
    includeDisabled = false,
  ): Promise<OrganizationTreeNode[]> {
    if (scope.kind === 'SUBTREE' && scope.orgUnitIds.length === 0) return []

    const rows = await this.prisma.organizationUnit.findMany({
      where: scope.kind === 'SUBTREE' ? { id: { in: scope.orgUnitIds } } : undefined,
      select: ORGANIZATION_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    })

    // SUBTREE 已裁剪掉范围外的祖先，缺失父节点应视为根节点而不是丢弃子树
    return buildOrganizationTree(rows, includeDisabled, scope.kind === 'SUBTREE')
  }

  async findById(id: string): Promise<OrganizationTreeNode> {
    const row = await this.prisma.organizationUnit.findUnique({
      where: { id },
      select: ORGANIZATION_SELECT,
    })

    if (!row) throw new NotFoundException('组织节点不存在')

    return { ...row, gradeYear: normalizeGradeYear(row.type, row.gradeYear), children: [] }
  }

  /**
   * 学校根节点 ID。
   *
   * 单学校系统只允许一个 SCHOOL 节点；用于判断某次授权是否覆盖全校，
   * 例如「查看未分班学生」这类无法按班级范围过滤的场景。
   */
  async getSchoolRootId(): Promise<string | null> {
    const root = await this.prisma.organizationUnit.findFirst({
      where: { type: 'SCHOOL' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })

    return root?.id ?? null
  }

  /**
   * 给定组织集合中是否包含学校级节点。
   *
   * 用于判断某次授权是否覆盖整个学校（例如查看未分班学生）。
   * 不假设「全局只有一个 SCHOOL」，避免测试或迁移环境中的多根节点被误判。
   */
  async hasSchoolNode(ids: string[]): Promise<boolean> {
    if (ids.length === 0) return false

    const count = await this.prisma.organizationUnit.count({
      where: { id: { in: ids }, type: 'SCHOOL' },
    })

    return count > 0
  }

  /**
   * 创建组织节点
   *
   * 事务内顺序（READ COMMITTED + 行锁）：
   * 1. 解析「根 → 直接父节点」的完整祖先链；
   * 2. 按根到叶的顺序锁定整条链（与停用事务的加锁顺序一致）；
   * 3. 重新读取链上每一行的最新状态，校验层级与「全部 ACTIVE」；
   * 4. 校验同级名称 / 全局编码唯一；
   * 5. 写入节点并写审计（同一事务）。
   *
   * 因为创建必须先拿到整条祖先链的锁，停用任意祖先的事务会与之串行化：
   * 停用先成功 → 本请求拿到锁后读到 DISABLED 而失败；
   * 创建先成功 → 停用事务在拿到链锁后再读子树，能看到新节点并据此判断。
   */
  async create(
    input: CreateOrganizationInput,
    actorId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<OrganizationTreeNode> {
    const name = input.name.trim()
    const code = input.code.trim()

    if (!name || !code) {
      throw new BadRequestException('组织名称与编码不能为空')
    }

    // 非班级节点即使绕过前端直接调用接口，也不允许写入入学年份
    assertGradeYearWritable(input.type, input.gradeYear)

    const expectedParentType = ORGANIZATION_PARENT_TYPE[input.type]
    const parentId = input.parentId ?? null

    if (expectedParentType === null && parentId !== null) {
      throw new BadRequestException('学校节点不允许指定父节点')
    }

    if (expectedParentType !== null && !parentId) {
      throw new BadRequestException(
        `${TYPE_LABEL[input.type]}必须挂载在${TYPE_LABEL[expectedParentType]}节点下`,
      )
    }

    const createInTx = async (db: Prisma.TransactionClient) => {
      if (parentId) {
        const chainIds = await this.resolveAncestorChain(db, parentId)

        await lockOrganizationRows(db, chainIds)
        await this.assertChainAllActive(db, chainIds, input.type, 'create')
      } else {
        const existingSchool = await db.organizationUnit.findFirst({
          where: { type: 'SCHOOL' },
          select: { id: true },
        })

        if (existingSchool) {
          throw new ConflictException('系统只允许存在一个学校根节点')
        }
      }

      await this.assertNameAvailable(db, parentId, name)
      await this.assertCodeAvailable(db, code)

      const created = await db.organizationUnit.create({
        data: {
          name,
          code,
          type: input.type,
          parentId,
          sortOrder: input.sortOrder ?? 0,
          // 未填写时保持 NULL，不做任何编码/名称推断
          gradeYear: input.gradeYear ?? null,
          createdById: actorId,
        },
        select: ORGANIZATION_SELECT,
      })

      await this.audit.record(
        {
          actor: { type: 'USER', userId: actorId },
          action: 'organization.unit.create',
          targetType: 'ORGANIZATION_UNIT',
          targetId: created.id,
          scopeOrgUnitId: created.id,
          source: 'WEB',
          after: this.toAuditUnit(created),
        },
        db,
      )

      return {
        ...created,
        gradeYear: normalizeGradeYear(created.type, created.gradeYear),
        children: [],
      }
    }

    try {
      return tx
        ? await createInTx(tx)
        : await this.prisma.$transaction(createInTx, ORGANIZATION_WRITE_TX)
    } catch (error) {
      // 并发创建同名或同编码时由唯一索引兜底，统一转换为 409
      throw await this.toOrganizationConflict(error, { parentId, name, code })
    }
  }

  /**
   * 更新组织节点。
   *
   * 只允许修改名称、排序、状态与班级入学年份：
   * 变更 type / code / parentId 会破坏既有角色分配的组织范围语义，
   * 需要时应新建节点并迁移分配记录。
   *
   * 事务内顺序（READ COMMITTED + 行锁）：
   * 1. 锁定「根 → 自身」的完整链（与创建操作同一加锁顺序）；
   * 2. 重新读取当前行，按数据库中的真实类型校验字段；
   * 3. 启用：完整祖先链必须 ACTIVE；停用：执行子树前置检查；
   * 4. 只更新真正发生变化的字段；
   * 5. 写入审计（同一事务，失败则整体回滚）。
   */
  async update(
    id: string,
    input: UpdateOrganizationInput,
    actorId: string,
  ): Promise<OrganizationUpdateResult> {
    /** 唯一约束冲突时用于判断到底是名称还是编码冲突 */
    const conflictContext: { parentId: string | null; name: string } = { parentId: null, name: '' }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 目标节点自身不存在时直接 404，不要退化成「祖先链异常」的 400
        const target = await tx.organizationUnit.findUnique({
          where: { id },
          select: { parentId: true },
        })

        if (!target) throw new NotFoundException('组织节点不存在')

        const chainIds = await this.resolveAncestorChain(tx, id)

        await lockOrganizationRows(tx, chainIds)

        const current = await tx.organizationUnit.findUnique({
          where: { id },
          select: ORGANIZATION_SELECT,
        })

        if (!current) throw new NotFoundException('组织节点不存在')

        const data = this.buildUpdateData(current, input)
        const nextStatus =
          input.status !== undefined && input.status !== current.status ? input.status : undefined

        conflictContext.parentId = current.parentId
        conflictContext.name = data.name ?? current.name

        let warnings: OrganizationDisableWarning[] = []

        if (nextStatus === 'ACTIVE') {
          // 恢复必须是自下而上的：完整祖先链全部可用才允许
          await this.assertChainAllActive(tx, chainIds.slice(0, -1), current.type, 'enable')
        }

        if (nextStatus === 'DISABLED') {
          warnings = await this.inspectBeforeDisable(tx, current)
        }

        // 只有真正改名时才做同级重名检查，避免无意义的查询
        if (data.name !== undefined && data.name !== current.name) {
          await this.assertNameAvailable(tx, current.parentId, data.name, id)
        }

        const diff = this.buildUpdateDiff(current, data, nextStatus, warnings)

        // 没有任何实际变化：不写库、不写审计，直接返回当前状态
        if (!diff.changed) return this.toUpdateResult(current)

        const updated = await tx.organizationUnit.update({
          where: { id },
          data,
          select: ORGANIZATION_SELECT,
        })

        await this.audit.record(
          {
            actor: { type: 'USER', userId: actorId },
            action: diff.action,
            targetType: 'ORGANIZATION_UNIT',
            targetId: id,
            scopeOrgUnitId: id,
            source: 'WEB',
            before: diff.before,
            after: diff.after,
            reason: input.reason ?? null,
          },
          tx,
        )

        return this.toUpdateResult(updated, warnings)
      }, ORGANIZATION_WRITE_TX)
    } catch (error) {
      throw await this.toOrganizationConflict(error, conflictContext)
    }
  }

  /** 规范化并校验可写字段；状态只在真正变化时才进入待更新数据 */
  private buildUpdateData(
    current: OrganizationRow,
    input: UpdateOrganizationInput,
  ): OrganizationUpdateData {
    const data: OrganizationUpdateData = {}

    if (input.name !== undefined) {
      const name = input.name.trim()

      if (!name) throw new BadRequestException('组织名称不能为空')

      data.name = name
    }

    if (input.sortOrder !== undefined) {
      data.sortOrder = input.sortOrder
    }

    if (input.gradeYear !== undefined) {
      assertGradeYearWritable(current.type, input.gradeYear)

      // null 表示清空；未传（undefined）时不进入这里，保持原值
      data.gradeYear = input.gradeYear
    }

    if (input.status !== undefined && input.status !== current.status) {
      data.status = input.status
    }

    return data
  }

  /**
   * 计算审计 before / after
   *
   * 只包含真正发生变化的字段；没有变化时 changed 为 false，
   * 由调用方跳过写库与审计，避免产生「虚假修改」记录。
   */
  private buildUpdateDiff(
    current: OrganizationRow,
    data: OrganizationUpdateData,
    nextStatus: OrganizationStatus | undefined,
    warnings: OrganizationDisableWarning[] = [],
  ): {
    changed: boolean
    action: string
    before: Record<string, AuditJsonValue>
    after: Record<string, AuditJsonValue>
  } {
    const before: Record<string, AuditJsonValue> = {}
    const after: Record<string, AuditJsonValue> = {}

    if (data.name !== undefined && data.name !== current.name) {
      before['name'] = current.name
      after['name'] = data.name
    }

    if (data.sortOrder !== undefined && data.sortOrder !== current.sortOrder) {
      before['sortOrder'] = current.sortOrder
      after['sortOrder'] = data.sortOrder
    }

    if (data.gradeYear !== undefined) {
      const nextGradeYear = data.gradeYear ?? null
      const prevGradeYear = current.gradeYear ?? null

      if (nextGradeYear !== prevGradeYear) {
        before['gradeYear'] = prevGradeYear
        after['gradeYear'] = nextGradeYear
      }
    }

    if (nextStatus) {
      before['status'] = current.status
      after['status'] = nextStatus
    }

    // 停用警告只记录「保留了多少条关系」，不复制关联人员明细
    if (nextStatus === 'DISABLED' && warnings.length > 0) {
      const retained: Record<string, AuditJsonValue> = {}

      for (const warning of warnings) retained[warning.code] = warning.count

      after['retained'] = retained
    }

    const changed = Object.keys(after).length > 0
    const action =
      nextStatus === 'DISABLED'
        ? 'organization.unit.disable'
        : nextStatus === 'ACTIVE'
          ? 'organization.unit.enable'
          : 'organization.unit.update'

    return { changed, action, before, after }
  }

  /** 停用前置检查：保留原有的学生保护 / 后代保护 / 关系警告规则 */
  private async inspectBeforeDisable(
    tx: Prisma.TransactionClient,
    current: OrganizationRow,
  ): Promise<OrganizationDisableWarning[]> {
    if (current.type === 'SCHOOL') {
      const activeSchools = await tx.organizationUnit.count({
        where: { type: 'SCHOOL', status: 'ACTIVE' },
      })

      if (activeSchools <= 1) {
        throw new BadRequestException('系统必须保留一个启用的学校根节点')
      }
    }

    const inspection = await this.disableCheck.inspect(current.id, tx)

    return inspection.warnings
  }

  /** 统一响应：班级年份归一化 + 仅在实际存在有效关系时附带 warnings */
  private toUpdateResult(
    row: OrganizationRow,
    warnings: OrganizationDisableWarning[] = [],
  ): OrganizationUpdateResult {
    const node: OrganizationUpdateResult = {
      ...row,
      gradeYear: normalizeGradeYear(row.type, row.gradeYear),
      children: [],
    }

    if (warnings.length > 0) {
      node.warnings = warnings
    }

    return node
  }

  /** 审计快照：创建组织后写入的最小必要信息 */
  private toAuditUnit(row: OrganizationRow): Record<string, AuditJsonValue> {
    return {
      name: row.name,
      code: row.code,
      type: row.type,
      status: row.status,
      parentId: row.parentId,
      sortOrder: row.sortOrder,
      gradeYear: normalizeGradeYear(row.type, row.gradeYear),
    }
  }

  /**
   * 解析「根 → 起点」的完整链（返回顺序为根在前）
   *
   * parentId 不可修改，因此链结构稳定；状态每次都重新读取，不使用缓存。
   */
  private async resolveAncestorChain(
    tx: Prisma.TransactionClient,
    startId: string,
  ): Promise<string[]> {
    const chain: string[] = []
    const seen = new Set<string>()
    let cursor: string | null = startId

    while (cursor) {
      if (seen.has(cursor) || chain.length >= MAX_ORGANIZATION_DEPTH) {
        throw new BadRequestException('组织层级异常：检测到循环引用或超出四层结构')
      }

      seen.add(cursor)
      chain.push(cursor)

      const row: { parentId: string | null } | null = await tx.organizationUnit.findUnique({
        where: { id: cursor },
        select: { parentId: true },
      })

      if (!row) throw new BadRequestException('上级组织节点不存在，无法校验组织层级')

      cursor = row.parentId
    }

    return chain.toReversed()
  }

  /**
   * 校验「根 → 父」整条链：层级类型正确且每一级都 ACTIVE
   *
   * 只检查直接父节点是不够的：祖先停用后，中间仍为 ACTIVE 的后代
   * 不应再产出新的有效组织。
   */
  private async assertChainAllActive(
    tx: Prisma.TransactionClient,
    chainIds: string[],
    childType: OrganizationType,
    action: 'create' | 'enable',
  ): Promise<void> {
    const expected = EXPECTED_ANCESTOR_TYPES[childType]
    const expectedPath = expected.map((type) => TYPE_LABEL[type]).join(' → ')

    if (chainIds.length !== expected.length) {
      throw new BadRequestException(
        `组织层级不完整：${TYPE_LABEL[childType]}必须位于 ${expectedPath} 之下`,
      )
    }

    const rows: OrganizationChainRow[] = await tx.organizationUnit.findMany({
      where: { id: { in: chainIds } },
      select: { id: true, name: true, type: true, status: true, parentId: true },
    })

    const byId = new Map(rows.map((row) => [row.id, row]))

    for (const [index, id] of chainIds.entries()) {
      const row = byId.get(id)

      if (!row) throw new BadRequestException('上级组织节点不存在，无法校验组织层级')

      if (row.type !== expected[index]) {
        throw new BadRequestException(
          `组织层级不合法：${TYPE_LABEL[childType]}的上级依次必须是 ${expectedPath}`,
        )
      }

      if (row.status !== 'ACTIVE') {
        const suffix = action === 'create' ? '不能在其下创建下级组织' : '不能在其下恢复组织'

        throw new BadRequestException(`上级组织「${row.name}」已停用，${suffix}`)
      }
    }
  }

  /** 同级重名校验（停用节点同样参与）；更新时排除自身 */
  private async assertNameAvailable(
    client: Prisma.TransactionClient | PrismaService,
    parentId: string | null,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicated = await client.organizationUnit.findFirst({
      where: {
        parentId,
        name,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    })

    if (duplicated) {
      throw new ConflictException(DUPLICATE_NAME_MESSAGE)
    }
  }

  private async assertCodeAvailable(
    client: Prisma.TransactionClient | PrismaService,
    code: string,
  ): Promise<void> {
    const duplicated = await client.organizationUnit.findUnique({
      where: { code },
      select: { id: true },
    })

    if (duplicated) {
      throw new ConflictException('组织编码已存在')
    }
  }

  /**
   * 把 Prisma 唯一约束冲突转换成明确的 409
   *
   * 不同驱动返回的 meta.target 形式不一致（字段名 / 索引名 / 缺失），
   * 因此先按 target 判断，无法判断时再按当前库中的实际数据探测。
   */
  private async toOrganizationConflict(
    error: unknown,
    context: { parentId: string | null; name: string; code?: string },
  ): Promise<unknown> {
    if (isWriteConflictError(error)) {
      return new ConflictException('组织数据正在被其他操作修改，请稍后重试')
    }

    if (!isUniqueConstraintError(error)) return error

    const target = readConflictTarget(error)

    if (/code/i.test(target)) return new ConflictException('组织编码已存在')
    if (/(name|parent)/i.test(target)) return new ConflictException(DUPLICATE_NAME_MESSAGE)

    if (context.code) {
      const byCode = await this.prisma.organizationUnit.findUnique({
        where: { code: context.code },
        select: { id: true },
      })

      if (byCode) return new ConflictException('组织编码已存在')
    }

    const byName = await this.prisma.organizationUnit.findFirst({
      where: { parentId: context.parentId, name: context.name },
      select: { id: true },
    })

    if (byName) return new ConflictException(DUPLICATE_NAME_MESSAGE)

    return new ConflictException('组织数据已存在，请检查名称或编码')
  }

  /** 祖先 id 列表（由近到远，不含自身） */
  async getAncestorIds(id: string): Promise<string[]> {
    const ancestors: string[] = []
    const seen = new Set<string>([id])

    let cursor: string | null =
      (
        await this.prisma.organizationUnit.findUnique({
          where: { id },
          select: { parentId: true },
        })
      )?.parentId ?? null

    while (cursor) {
      if (seen.has(cursor)) break

      seen.add(cursor)
      ancestors.push(cursor)

      cursor =
        (
          await this.prisma.organizationUnit.findUnique({
            where: { id: cursor },
            select: { parentId: true },
          })
        )?.parentId ?? null
    }

    return ancestors
  }

  /** 后代 id 列表（含自身），用于计算数据范围 */
  /**
   * 授权用组织子树（失败关闭）
   *
   * 规则：
   * 1. 授权根节点自身必须 ACTIVE；
   * 2. 授权根节点的完整祖先链必须 ACTIVE（祖先停用则整条授权失效）；
   * 3. 向下遍历时只进入 ACTIVE 子节点，停用节点及其整棵子树都不产生范围；
   * 4. 不修改任何数据：恢复 ACTIVE 后，未撤销且未过期的分配自动恢复生效。
   *
   * 返回空数组表示该范围当前不产生任何授权。
   */
  async getSubtreeIds(id: string): Promise<string[]> {
    if (!(await this.isPathActive(id))) return []

    const result = new Set<string>([id])
    let frontier = [id]

    while (frontier.length > 0) {
      const rows = await this.prisma.organizationUnit.findMany({
        where: { parentId: { in: frontier }, status: 'ACTIVE' },
        select: { id: true },
      })

      frontier = rows.map((row) => row.id).filter((childId) => !result.has(childId))

      for (const childId of frontier) result.add(childId)
    }

    return [...result]
  }

  /**
   * 管理用组织子树（包含停用后代）
   *
   * 用于「修改/启用」场景：授权根节点与祖先链必须 ACTIVE，
   * 但允许把子树里已停用的节点一并返回，否则停用后将无法再次启用。
   * 读取与业务访问仍然使用 getSubtreeIds（只含 ACTIVE）。
   */
  async getManageableSubtreeIds(id: string): Promise<string[]> {
    if (!(await this.isPathActive(id))) return []

    const result = new Set<string>([id])
    let frontier = [id]

    while (frontier.length > 0) {
      const rows = await this.prisma.organizationUnit.findMany({
        where: { parentId: { in: frontier } },
        select: { id: true, status: true },
      })

      const next: string[] = []

      for (const row of rows) {
        if (result.has(row.id)) continue

        // 停用节点本身纳入管理范围（否则无法重新启用），
        // 但不继续向下展开，避免绕过「停用祖先阻断后代」的规则。
        result.add(row.id)

        if (row.status === 'ACTIVE') next.push(row.id)
      }

      frontier = next
    }

    return [...result]
  }

  /** 节点自身及其完整祖先链是否全部 ACTIVE */
  async isPathActive(id: string): Promise<boolean> {
    const seen = new Set<string>()
    let cursor: string | null = id

    while (cursor) {
      if (seen.has(cursor)) return false

      seen.add(cursor)

      const row: { status: OrganizationStatus; parentId: string | null } | null =
        await this.prisma.organizationUnit.findUnique({
          where: { id: cursor },
          select: { status: true, parentId: true },
        })

      if (!row || row.status !== 'ACTIVE') return false

      cursor = row.parentId
    }

    return true
  }

  /** 目标节点是否落在给定组织范围（含范围根节点）之内 */
  async isWithinScope(targetId: string, scopeRootId: string): Promise<boolean> {
    if (targetId === scopeRootId) return true

    return (await this.getAncestorIds(targetId)).includes(scopeRootId)
  }

  /** 要求节点存在且启用，供角色分配与业务写入前校验 */
  async assertActive(id: string): Promise<void> {
    const row = await this.prisma.organizationUnit.findUnique({
      where: { id },
      select: { status: true },
    })

    if (!row) throw new NotFoundException('组织节点不存在')

    if (row.status !== 'ACTIVE') {
      throw new BadRequestException('组织节点已停用')
    }
  }
}
