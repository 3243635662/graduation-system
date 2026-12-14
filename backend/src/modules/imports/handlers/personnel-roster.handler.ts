import { Injectable } from '@nestjs/common'

import type { ImportType, Prisma } from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { StaffAccountService, type StaffKind } from '../../profiles/staff-account.service.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportPreviewContext,
  ImportRowVerdict,
} from '../import-handler.js'

const EMPLOYEE_NO = /^[A-Za-z0-9_-]{1,32}$/

/** kind 用中文文案，避免导入表出现内部枚举值 */
const KIND_LABELS: Readonly<Record<string, StaffKind>> = {
  教师: 'TEACHER',
  辅导员: 'COUNSELOR',
  工作人员: 'STAFF',
  行政人员: 'STAFF',
  TEACHER: 'TEACHER',
  COUNSELOR: 'COUNSELOR',
  STAFF: 'STAFF',
}

interface PersonnelRowData {
  employeeNo: string | null
  name: string | null
  organizationCode: string | null
  rawKind: string | null
  kind: StaffKind | null
  positionName: string | null
  teacherNo: string | null
  title: string | null
}

function readText(n: Record<string, unknown>, key: string): string | null {
  const value = n[key]

  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number') return String(value)

  return null
}

function readRow(row: GenericParsedRow): PersonnelRowData {
  const n = row.normalized
  const rawKind = readText(n, 'kind')
  const kind = rawKind ? (KIND_LABELS[rawKind] ?? KIND_LABELS[rawKind.toUpperCase()] ?? null) : null

  return {
    employeeNo: readText(n, 'employeeNo'),
    name: readText(n, 'name'),
    organizationCode: readText(n, 'organizationCode'),
    rawKind,
    kind,
    positionName: readText(n, 'positionName'),
    teacherNo: readText(n, 'teacherNo'),
    title: readText(n, 'title'),
  }
}

/**
 * 教职工名单导入（涵盖教师、辅导员与工作人员）。
 *
 * 账号由 StaffAccountService 统一创建：
 * - 教师才授予 TEACHER 并建立 TeacherProfile；
 * - 辅导员/工作人员不推断任何角色；
 * - 岗位名称永远不参与角色授权。
 */
@Injectable()
export class PersonnelRosterHandler implements ImportHandler {
  readonly type: ImportType = 'PERSONNEL_ROSTER'
  readonly requiresBatch = false

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'employeeNo', header: '工号', aliases: ['人员工号', 'employeeNo'], required: true },
    { key: 'name', header: '姓名', aliases: ['realName', 'name'], required: true },
    {
      key: 'organizationCode',
      header: '组织编码',
      aliases: ['所属组织编码', '院系编码', 'organizationCode'],
      required: true,
    },
    {
      key: 'kind',
      header: '人员类型',
      aliases: ['身份', '类型', 'kind'],
      required: true,
    },
    { key: 'positionName', header: '岗位', aliases: ['岗位名称', '职务', 'positionName'] },
    { key: 'teacherNo', header: '教师工号', aliases: ['教师编号', 'teacherNo'] },
    { key: 'title', header: '职称', aliases: ['title'] },
  ]

  readonly guideLines = [
    '人员类型填写：教师 / 辅导员 / 工作人员',
    '工号即登录标识，账号邮箱留空，首次登录后自行修改初始密码',
    '只有教师会授予 TEACHER 并建立教师档案（可填教师工号与职称，教师工号留空默认同工号）；岗位名称不产生任何角色',
    '正式组织归属必须是启用状态的学校 / 院系 / 专业编码，不能填班级',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffAccounts: StaffAccountService,
  ) {}

  /**
   * 匹配正式组织节点（学校 / 院系 / 专业）：
   * 优先按组织编码精确匹配；若未命中，兼容带批次后缀的前缀匹配。
   */
  private async resolveOrganization(code: string) {
    const exact = await this.prisma.organizationUnit.findFirst({
      where: {
        code,
        status: 'ACTIVE',
        type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR'] },
      },
      select: { id: true, type: true },
    })

    if (exact) return exact

    return this.prisma.organizationUnit.findFirst({
      where: {
        code: { startsWith: `${code}-` },
        status: 'ACTIVE',
        type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR'] },
      },
      select: { id: true, type: true },
    })
  }

  async validatePreview(
    rows: GenericParsedRow[],
    _context: ImportPreviewContext,
  ): Promise<ImportRowVerdict[]> {
    const invalid = (errorCode: string, errorMessage: string): ImportRowVerdict => ({
      status: 'INVALID',
      errorCode,
      errorMessage,
      entityId: null,
    })

    // 批量预加载，避免逐行 N+1 查询
    const parsedRows = rows.map(readRow)
    const employeeNos = [
      ...new Set(parsedRows.map((item) => item.employeeNo).filter((v): v is string => Boolean(v))),
    ]
    const teacherNos = [
      ...new Set(
        parsedRows
          .filter((item) => item.kind === 'TEACHER')
          .map((item) => item.teacherNo || item.employeeNo)
          .filter((v): v is string => Boolean(v)),
      ),
    ]

    const [existingPersonnel, existingTeachers, activeOrgs] = await Promise.all([
      employeeNos.length > 0
        ? this.prisma.personnelProfile.findMany({
            where: { employeeNo: { in: employeeNos } },
            select: { id: true, employeeNo: true },
          })
        : Promise.resolve([]),
      teacherNos.length > 0
        ? this.prisma.teacherProfile.findMany({
            where: { teacherNo: { in: teacherNos } },
            select: { id: true, teacherNo: true },
          })
        : Promise.resolve([]),
      this.prisma.organizationUnit.findMany({
        where: {
          status: 'ACTIVE',
          type: { in: ['SCHOOL', 'DEPARTMENT', 'MAJOR'] },
        },
        select: { id: true, code: true, type: true },
      }),
    ])

    const existingEmployeeMap = new Map(existingPersonnel.map((p) => [p.employeeNo, p.id]))
    const existingTeacherSet = new Set(existingTeachers.map((t) => t.teacherNo))

    const matchOrg = (code: string) =>
      activeOrgs.find((o) => o.code === code) ??
      activeOrgs.find((o) => o.code.startsWith(`${code}-`)) ??
      null

    const seenEmployees = new Set<string>()
    const seenTeachers = new Set<string>()
    const verdicts: ImportRowVerdict[] = []

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!

      if (row.parseError) {
        verdicts.push(invalid(row.parseError.code, row.parseError.message))
        continue
      }

      const data = parsedRows[index]!

      if (!data.employeeNo || !EMPLOYEE_NO.test(data.employeeNo)) {
        verdicts.push(invalid('EMPLOYEE_NO_INVALID', `第 ${row.rowNumber} 行工号格式非法`))
        continue
      }

      if (!data.name) {
        verdicts.push(invalid('NAME_REQUIRED', `第 ${row.rowNumber} 行缺少姓名`))
        continue
      }

      if (!data.organizationCode) {
        verdicts.push(invalid('ORGANIZATION_REQUIRED', `第 ${row.rowNumber} 行缺少组织编码`))
        continue
      }

      if (!data.kind) {
        verdicts.push(
          invalid(
            'KIND_INVALID',
            `第 ${row.rowNumber} 行人员类型无效（请填写：教师 / 辅导员 / 工作人员）`,
          ),
        )
        continue
      }

      if (seenEmployees.has(data.employeeNo)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行工号在文件内重复`))
        continue
      }

      seenEmployees.add(data.employeeNo)

      const existingId = existingEmployeeMap.get(data.employeeNo)
      if (existingId) {
        verdicts.push({
          status: 'EXISTING',
          errorCode: null,
          errorMessage: '该工号已存在档案，跳过',
          entityId: existingId,
        })
        continue
      }

      const organization = matchOrg(data.organizationCode)
      if (!organization) {
        verdicts.push(
          invalid(
            'ORGANIZATION_INVALID',
            `第 ${row.rowNumber} 行组织编码「${data.organizationCode}」无效或不是启用状态的学校/院系/专业`,
          ),
        )
        continue
      }

      if (data.kind === 'TEACHER') {
        const effectiveTeacherNo = data.teacherNo || data.employeeNo

        if (!EMPLOYEE_NO.test(effectiveTeacherNo)) {
          verdicts.push(invalid('TEACHER_NO_INVALID', `第 ${row.rowNumber} 行教师工号格式非法`))
          continue
        }

        if (seenTeachers.has(effectiveTeacherNo)) {
          verdicts.push(
            invalid('TEACHER_NO_DUPLICATE', `第 ${row.rowNumber} 行教师工号在文件内重复`),
          )
          continue
        }

        seenTeachers.add(effectiveTeacherNo)

        if (existingTeacherSet.has(effectiveTeacherNo)) {
          verdicts.push(
            invalid(
              'TEACHER_NO_EXISTS',
              `第 ${row.rowNumber} 行教师工号「${effectiveTeacherNo}」已被占用`,
            ),
          )
          continue
        }
      }

      verdicts.push({
        status: 'VALID',
        errorCode: null,
        errorMessage: null,
        entityId: null,
      })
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
      const organization = await this.resolveOrganization(data.organizationCode!)

      if (!organization || !data.kind) continue

      // 走统一账号创建服务，不直接写 User / UserRole / Profile
      await this.staffAccounts.create(
        {
          employeeNo: data.employeeNo!,
          name: data.name!,
          primaryOrganizationUnitId: organization.id,
          kind: data.kind,
          positionName: data.positionName,
          teacherNo: data.teacherNo,
          title: data.title,
        },
        context.actorUserId,
        ...(tx === undefined ? [] : [tx]),
      )

      insertedRows += 1
    }

    return { insertedRows, skippedRows: rows.length - insertedRows }
  }
}
