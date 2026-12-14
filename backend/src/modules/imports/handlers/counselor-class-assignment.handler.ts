import { Injectable } from '@nestjs/common'

import type { ImportType, Prisma } from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { CounselorClassAssignmentService } from '../../profiles/counselor-class-assignment.service.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportRowVerdict,
} from '../import-handler.js'

const EMPLOYEE_NO = /^[A-Za-z0-9_-]{1,32}$/

interface CounselorClassRowData {
  employeeNo: string | null
  classCode: string | null
  validUntil: Date | null
}

function readRow(row: GenericParsedRow): CounselorClassRowData {
  const n = row.normalized
  const text = (key: string): string | null =>
    typeof n[key] === 'string' && String(n[key]).trim() !== '' ? String(n[key]).trim() : null
  const rawDate = text('validUntil')
  const parsedDate = rawDate ? new Date(rawDate) : null

  return {
    employeeNo: text('employeeNo'),
    classCode: text('classCode'),
    validUntil: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
  }
}

/**
 * 辅导员—班级负责关系导入。
 *
 * 只引用已存在的人员档案与组织节点，统一调用 CounselorClassAssignmentService.assign，
 * 由业务 Service 处理有效期、重叠、角色授权与缓存失效，不直接批量写关系表。
 */
@Injectable()
export class CounselorClassAssignmentHandler implements ImportHandler {
  readonly type: ImportType = 'COUNSELOR_CLASS_ASSIGNMENT'
  readonly requiresBatch = false

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'employeeNo', header: '辅导员工号', required: true },
    { key: 'classCode', header: '班级编码', required: true },
    { key: 'validUntil', header: '有效期至（可选）' },
  ]

  readonly guideLines = [
    '辅导员工号必须已由学校导入并创建账号',
    '班级编码必须匹配已存在的有效班级',
    '同一辅导员与班级在有效期内不能重复分配',
    '导入不会覆盖已有负责关系，重复关系会跳过',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly counselorAssignments: CounselorClassAssignmentService,
  ) {}

  private async resolveCounselor(employeeNo: string) {
    return this.prisma.personnelProfile.findUnique({
      where: { employeeNo },
      select: { userId: true },
    })
  }

  private async resolveClass(classCode: string) {
    return this.prisma.organizationUnit.findFirst({
      where: { code: { startsWith: `${classCode}-` }, type: 'CLASS', status: 'ACTIVE' },
      select: { id: true },
    })
  }

  dedupeKey(row: GenericParsedRow): string | null {
    const data = readRow(row)
    return `${data.employeeNo}:${data.classCode}`
  }

  async validatePreview(rows: GenericParsedRow[]): Promise<ImportRowVerdict[]> {
    const invalid = (errorCode: string, errorMessage: string): ImportRowVerdict => ({
      status: 'INVALID',
      errorCode,
      errorMessage,
      entityId: null,
    })

    // 整批预取：辅导员账号、启用班级与有效负责关系各查一次
    const parsedRows = rows.map(readRow)
    const employeeNos = [
      ...new Set(parsedRows.map((item) => item.employeeNo).filter((v): v is string => Boolean(v))),
    ]
    const now = new Date()

    const [counselors, activeClasses, activeAssignments] = await Promise.all([
      employeeNos.length > 0
        ? this.prisma.personnelProfile.findMany({
            where: { employeeNo: { in: employeeNos } },
            select: { employeeNo: true, userId: true },
          })
        : Promise.resolve([]),
      this.prisma.organizationUnit.findMany({
        where: { type: 'CLASS', status: 'ACTIVE' },
        select: { id: true, code: true },
      }),
      this.prisma.counselorClassAssignment.findMany({
        where: {
          revokedAt: null,
          OR: [{ validUntil: null }, { validUntil: { gt: now } }],
        },
        select: { id: true, userId: true, classId: true },
      }),
    ])

    const counselorUserIds = new Map(counselors.map((c) => [c.employeeNo, c.userId]))
    activeClasses.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    const matchClass = (classCode: string) =>
      activeClasses.find((item) => item.code.startsWith(`${classCode}-`)) ?? null
    const existingAssignmentIds = new Map(
      activeAssignments.map((a) => [`${a.userId}:${a.classId}`, a.id]),
    )
    const activeAssignmentKeys = new Set(existingAssignmentIds.keys())

    const seen = new Set<string>()
    const verdicts: ImportRowVerdict[] = []

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!

      if (row.parseError) {
        verdicts.push(invalid(row.parseError.code, row.parseError.message))
        continue
      }

      const data = parsedRows[index]!

      if (!data.employeeNo || !EMPLOYEE_NO.test(data.employeeNo)) {
        verdicts.push(invalid('EMPLOYEE_NO_INVALID', `第 ${row.rowNumber} 行辅导员工号格式非法`))
        continue
      }

      if (!data.classCode) {
        verdicts.push(invalid('CLASS_REQUIRED', `第 ${row.rowNumber} 行缺少班级编码`))
        continue
      }

      const key = `${data.employeeNo}:${data.classCode}`
      if (seen.has(key)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行关系在文件内重复`))
        continue
      }
      seen.add(key)

      const userId = counselorUserIds.get(data.employeeNo)
      if (!userId) {
        verdicts.push(invalid('COUNSELOR_NOT_FOUND', `第 ${row.rowNumber} 行辅导员账号不存在`))
        continue
      }

      const klass = matchClass(data.classCode)
      if (!klass) {
        verdicts.push(invalid('CLASS_NOT_FOUND', `第 ${row.rowNumber} 行班级编码未匹配到有效班级`))
        continue
      }

      const assignmentKey = `${userId}:${klass.id}`
      const existingId = activeAssignmentKeys.has(assignmentKey)
        ? (existingAssignmentIds.get(assignmentKey) ?? null)
        : null

      verdicts.push(
        existingId
          ? {
              status: 'EXISTING',
              errorCode: null,
              errorMessage: '该辅导员已负责此班级，跳过',
              entityId: existingId,
            }
          : { status: 'VALID', errorCode: null, errorMessage: null, entityId: null },
      )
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
    let skippedRows = 0

    for (let index = 0; index < rows.length; index += 1) {
      const verdict = verdicts[index]

      if (verdict?.status === 'EXISTING') {
        skippedRows += 1
        continue
      }
      if (verdict?.status !== 'VALID') continue

      const data = readRow(rows[index]!)
      const counselor = await this.resolveCounselor(data.employeeNo!)
      const klass = await this.resolveClass(data.classCode!)

      if (!counselor?.userId || !klass) continue

      await this.counselorAssignments.assign(
        {
          userId: counselor.userId,
          classId: klass.id,
          validUntil: data.validUntil,
        },
        context.actorUserId,
        tx,
      )

      insertedRows += 1
    }

    return { insertedRows, skippedRows }
  }
}
