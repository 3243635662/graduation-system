import { Injectable } from '@nestjs/common'

import type { ImportType } from '../../../../generated/prisma/client.js'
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
const KIND_LABELS: Record<string, StaffKind> = {
  教师: 'TEACHER',
  辅导员: 'COUNSELOR',
  工作人员: 'STAFF',
  TEACHER: 'TEACHER',
  COUNSELOR: 'COUNSELOR',
  STAFF: 'STAFF',
}

interface PersonnelRowData {
  employeeNo: string | null
  name: string | null
  organizationCode: string | null
  kind: StaffKind
  positionName: string | null
  teacherNo: string | null
  title: string | null
}

function readRow(row: GenericParsedRow): PersonnelRowData {
  const n = row.normalized

  return {
    employeeNo: typeof n['employeeNo'] === 'string' ? n['employeeNo'].trim() : null,
    name: typeof n['name'] === 'string' ? n['name'].trim() : null,
    organizationCode:
      typeof n['organizationCode'] === 'string' ? n['organizationCode'].trim() : null,
    kind: KIND_LABELS[typeof n['kind'] === 'string' ? n['kind'].trim() : ''] ?? 'STAFF',
    positionName: typeof n['positionName'] === 'string' ? n['positionName'].trim() : null,
    teacherNo: typeof n['teacherNo'] === 'string' ? n['teacherNo'].trim() : null,
    title: typeof n['title'] === 'string' ? n['title'].trim() : null,
  }
}

/**
 * 教职工名单导入。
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
    { key: 'employeeNo', header: '工号', required: true },
    { key: 'name', header: '姓名', required: true },
    { key: 'organizationCode', header: '组织编码', required: true },
    {
      key: 'kind',
      header: '人员类型',
      aliases: ['身份'],
      required: true,
    },
    { key: 'positionName', header: '岗位', aliases: ['岗位名称'] },
    { key: 'teacherNo', header: '教师工号' },
    { key: 'title', header: '职称' },
  ]

  readonly guideLines = [
    '人员类型填写：教师 / 辅导员 / 工作人员',
    '工号即登录标识，账号邮箱留空，首次登录后自行修改初始密码',
    '只有教师会授予 TEACHER 并建立教师档案；岗位名称不产生任何角色',
    '正式组织归属必须是启用状态的学校/院系/专业，不能填班级',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffAccounts: StaffAccountService,
  ) {}

  /** 组织编码带批次后缀，按前缀匹配唯一启用节点 */
  private async resolveOrganization(code: string) {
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

    const seen = new Set<string>()
    const verdicts: ImportRowVerdict[] = []

    for (const row of rows) {
      if (row.parseError) {
        verdicts.push(invalid(row.parseError.code, row.parseError.message))
        continue
      }

      const data = readRow(row)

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

      if (seen.has(data.employeeNo)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行工号在文件内重复`))
        continue
      }

      seen.add(data.employeeNo)

      const organization = await this.resolveOrganization(data.organizationCode)

      if (!organization || !['SCHOOL', 'DEPARTMENT', 'MAJOR'].includes(organization.type)) {
        verdicts.push(
          invalid('ORGANIZATION_INVALID', `第 ${row.rowNumber} 行组织编码无效或不是院系层级`),
        )
        continue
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
  ): Promise<ImportConfirmResult> {
    let insertedRows = 0

    for (let index = 0; index < rows.length; index += 1) {
      if (verdicts[index]?.status !== 'VALID') continue

      const data = readRow(rows[index]!)
      const organization = await this.resolveOrganization(data.organizationCode!)

      if (!organization) continue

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
      )

      insertedRows += 1
    }

    return { insertedRows, skippedRows: rows.length - insertedRows }
  }
}
