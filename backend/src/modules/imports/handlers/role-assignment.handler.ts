import { RoleCode } from '@graduation/shared'
import { Injectable } from '@nestjs/common'

import type { ImportType, OrganizationType, Prisma } from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { RoleAssignmentsService } from '../../rbac/assignments/role-assignments.service.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportRowVerdict,
} from '../import-handler.js'

const IDENTIFIER = /^[A-Za-z0-9_-]{1,32}$/
const ASSIGNABLE = new Set<string>([
  RoleCode.SCHOOL_ADMIN,
  RoleCode.DEPARTMENT_ADMIN,
  RoleCode.MAJOR_ADMIN,
  RoleCode.CLASS_COORDINATOR,
])
const SCOPE_TYPE: Record<string, OrganizationType> = {
  [RoleCode.SCHOOL_ADMIN]: 'SCHOOL',
  [RoleCode.DEPARTMENT_ADMIN]: 'DEPARTMENT',
  [RoleCode.MAJOR_ADMIN]: 'MAJOR',
  [RoleCode.CLASS_COORDINATOR]: 'CLASS',
}

interface RoleAssignmentRowData {
  identifier: string | null
  roleCode: string | null
  organizationCode: string | null
  validUntil: Date | null
}

function readRow(row: GenericParsedRow): RoleAssignmentRowData {
  const n = row.normalized
  const text = (key: string): string | null =>
    typeof n[key] === 'string' && String(n[key]).trim() !== '' ? String(n[key]).trim() : null
  const rawDate = text('validUntil')
  const parsedDate = rawDate ? new Date(rawDate) : null

  return {
    identifier: text('employeeNo') ?? text('studentNo'),
    roleCode: text('roleCode'),
    organizationCode: text('organizationCode'),
    validUntil: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
  }
}

/**
 * RBAC 管理员授权导入。
 *
 * 独立授权、独立确认、独立审计：只引用已存在账号与组织节点，
 * 统一调用 RoleAssignmentsService.assign，不允许从职位名称自动提权，
 * 也不允许导入教师/辅导员信息时顺带授权。
 */
@Injectable()
export class RoleAssignmentHandler implements ImportHandler {
  readonly type: ImportType = 'ROLE_ASSIGNMENT'
  readonly requiresBatch = false

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'employeeNo', header: '工号（或学号填 studentNo）' },
    { key: 'studentNo', header: '学号（与工号二选一）' },
    { key: 'roleCode', header: '角色编码', required: true },
    { key: 'organizationCode', header: '组织编码', required: true },
    { key: 'validUntil', header: '有效期至（可选）' },
  ]

  readonly guideLines = [
    '仅支持 SCHOOL_ADMIN / DEPARTMENT_ADMIN / MAJOR_ADMIN / CLASS_COORDINATOR 四类授权',
    '账号必须已存在：工作人员/教师用 employeeNo，学生用 studentNo',
    '组织编码必须匹配对应类型的有效组织节点，协管员必须绑定班级',
    '本导入不授予 TEACHER / STUDENT 等业务身份，也不从岗位名称推断权限',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly roleAssignments: RoleAssignmentsService,
  ) {}

  private async resolveUserId(identifier: string) {
    const personnel = await this.prisma.personnelProfile.findUnique({
      where: { employeeNo: identifier },
      select: { userId: true },
    })
    if (personnel?.userId) return personnel.userId

    const student = await this.prisma.studentProfile.findUnique({
      where: { studentNo: identifier },
      select: { userId: true },
    })

    return student?.userId ?? null
  }

  private async resolveOrganization(code: string, type: OrganizationType) {
    return this.prisma.organizationUnit.findFirst({
      where: { code: { startsWith: `${code}-` }, type, status: 'ACTIVE' },
      select: { id: true },
    })
  }

  dedupeKey(row: GenericParsedRow): string | null {
    const data = readRow(row)
    return `${data.identifier}:${data.roleCode}:${data.organizationCode}`
  }

  async validatePreview(rows: GenericParsedRow[]): Promise<ImportRowVerdict[]> {
    const invalid = (errorCode: string, errorMessage: string): ImportRowVerdict => ({
      status: 'INVALID',
      errorCode,
      errorMessage,
      entityId: null,
    })

    // 整批预取：人员/学生账号与启用组织各查一次，组织按类型 + 编码前缀匹配
    const parsedRows = rows.map(readRow)
    const identifiers = [
      ...new Set(parsedRows.map((item) => item.identifier).filter((v): v is string => Boolean(v))),
    ]

    const [personnel, students, activeOrgs] = await Promise.all([
      identifiers.length > 0
        ? this.prisma.personnelProfile.findMany({
            where: { employeeNo: { in: identifiers } },
            select: { employeeNo: true, userId: true },
          })
        : Promise.resolve([]),
      identifiers.length > 0
        ? this.prisma.studentProfile.findMany({
            where: { studentNo: { in: identifiers } },
            select: { studentNo: true, userId: true },
          })
        : Promise.resolve([]),
      this.prisma.organizationUnit.findMany({
        where: {
          status: 'ACTIVE',
          type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR', 'CLASS'] },
        },
        select: { id: true, code: true, type: true },
      }),
    ])

    const personnelUserIds = new Map(personnel.map((p) => [p.employeeNo, p.userId]))
    const studentUserIds = new Map(students.map((s) => [s.studentNo, s.userId]))
    // 人员优先，未命中（或 userId 为空）时回退到学生档案
    const findUserId = (identifier: string) =>
      personnelUserIds.get(identifier) ?? studentUserIds.get(identifier) ?? null
    activeOrgs.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    const matchOrg = (code: string, type: OrganizationType) =>
      activeOrgs.find((org) => org.type === type && org.code.startsWith(`${code}-`)) ?? null

    const seen = new Set<string>()
    const verdicts: ImportRowVerdict[] = []

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!

      if (row.parseError) {
        verdicts.push(invalid(row.parseError.code, row.parseError.message))
        continue
      }

      const data = parsedRows[index]!

      if (!data.identifier || !IDENTIFIER.test(data.identifier)) {
        verdicts.push(invalid('IDENTIFIER_INVALID', `第 ${row.rowNumber} 行工号或学号格式非法`))
        continue
      }

      if (!data.roleCode || !ASSIGNABLE.has(data.roleCode)) {
        verdicts.push(
          invalid('ROLE_NOT_ASSIGNABLE', `第 ${row.rowNumber} 行角色编码不可通过导入授权`),
        )
        continue
      }

      if (!data.organizationCode) {
        verdicts.push(invalid('ORG_REQUIRED', `第 ${row.rowNumber} 行缺少组织编码`))
        continue
      }

      const key = `${data.identifier}:${data.roleCode}:${data.organizationCode}`
      if (seen.has(key)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行授权在文件内重复`))
        continue
      }
      seen.add(key)

      const userId = findUserId(data.identifier)
      if (!userId) {
        verdicts.push(invalid('USER_NOT_FOUND', `第 ${row.rowNumber} 行账号不存在或未激活`))
        continue
      }

      const org = matchOrg(data.organizationCode, SCOPE_TYPE[data.roleCode]!)
      if (!org) {
        verdicts.push(invalid('ORG_NOT_FOUND', `第 ${row.rowNumber} 行组织编码未匹配到有效节点`))
        continue
      }

      verdicts.push({ status: 'VALID', errorCode: null, errorMessage: null, entityId: null })
    }

    return verdicts
  }

  async confirm(
    rows: GenericParsedRow[],
    verdicts: ImportRowVerdict[],
    context: ImportConfirmContext,
    tx?: Prisma.TransactionClient,
  ): Promise<ImportConfirmResult> {
    let insertedRows = 0

    for (let index = 0; index < rows.length; index += 1) {
      if (verdicts[index]?.status !== 'VALID') continue

      const data = readRow(rows[index]!)
      const userId = await this.resolveUserId(data.identifier!)
      const org = await this.resolveOrganization(
        data.organizationCode!,
        SCOPE_TYPE[data.roleCode!]!,
      )

      if (!userId || !org) continue

      await this.roleAssignments.assign(
        context.actorUserId,
        {
          userId,
          roleCode: data.roleCode as (typeof RoleCode)[keyof typeof RoleCode],
          scopeOrgUnitId: org.id,
          validUntil: data.validUntil?.toISOString() ?? null,
        },
        tx,
      )

      insertedRows += 1
    }

    return { insertedRows, skippedRows: rows.length - insertedRows }
  }
}
