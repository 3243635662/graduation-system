import { Injectable } from '@nestjs/common'

import type { ImportType, Prisma } from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { StudentProfileService } from '../../profiles/student-profile.service.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportRowVerdict,
} from '../import-handler.js'

const STUDENT_NO = /^[A-Za-z0-9_-]{1,32}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface StudentRowData {
  studentNo: string | null
  name: string | null
  email: string | null
  classCode: string | null
  organizationCode: string | null
  enrollmentYear: number | null
  bindingCode: string | null
}

function readRow(row: GenericParsedRow): StudentRowData {
  const n = row.normalized
  const text = (key: string): string | null =>
    typeof n[key] === 'string' && String(n[key]).trim() !== '' ? String(n[key]).trim() : null
  const year = Number(n['enrollmentYear'])

  return {
    studentNo: text('studentNo'),
    name: text('name'),
    email: text('email')?.toLowerCase() ?? null,
    classCode: text('classCode'),
    organizationCode: text('organizationCode'),
    enrollmentYear: Number.isInteger(year) && year >= 1900 && year <= 2200 ? year : null,
    bindingCode: text('bindingCode'),
  }
}

/**
 * 学生花名册导入。
 *
 * - 建立可先于账号存在的学生档案，邮箱必填且用于后续激活；
 * - 激活码留空由服务端生成，写入只调用 StudentProfileService；
 * - 数据范围由 ImportCenterService 按学院/学校授权校验 organizationUnitId。
 */
@Injectable()
export class StudentRosterHandler implements ImportHandler {
  readonly type: ImportType = 'STUDENT_ROSTER'
  readonly requiresBatch = false

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'studentNo', header: '学号', required: true },
    { key: 'name', header: '姓名', required: true },
    { key: 'email', header: '邮箱', required: true },
    { key: 'classCode', header: '班级编码' },
    { key: 'organizationCode', header: '学院编码' },
    { key: 'enrollmentYear', header: '入学年份' },
    { key: 'bindingCode', header: '激活码' },
  ]

  readonly guideLines = [
    '邮箱必填：学生注册时必须使用与档案完全一致的邮箱',
    '激活码留空时由系统自动生成，导入后可批量发送到学生邮箱',
    '班级编码可留空，学生可以先建档后分班',
    '学院管理员只能导入本学院学生，学校管理员可导入全部学院',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: StudentProfileService,
  ) {}

  dedupeKey(row: GenericParsedRow): string | null {
    return readRow(row).studentNo
  }

  async validatePreview(rows: GenericParsedRow[]): Promise<ImportRowVerdict[]> {
    const invalid = (errorCode: string, errorMessage: string): ImportRowVerdict => ({
      status: 'INVALID',
      errorCode,
      errorMessage,
      entityId: null,
    })

    // 整批预取：学号档案与启用班级各查一次，避免逐行 N+1
    const parsedRows = rows.map(readRow)
    const studentNos = [
      ...new Set(parsedRows.map((item) => item.studentNo).filter((v): v is string => Boolean(v))),
    ]

    const [existingStudents, activeClasses] = await Promise.all([
      studentNos.length > 0
        ? this.prisma.studentProfile.findMany({
            where: { studentNo: { in: studentNos } },
            select: { id: true, studentNo: true },
          })
        : Promise.resolve([]),
      this.prisma.organizationUnit.findMany({
        where: { type: 'CLASS', status: 'ACTIVE' },
        select: { id: true, code: true },
      }),
    ])

    const existingStudentIds = new Map(existingStudents.map((s) => [s.studentNo, s.id]))
    activeClasses.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    const matchClass = (classCode: string) =>
      activeClasses.find((item) => item.code.startsWith(`${classCode}-`)) ?? null

    const seen = new Set<string>()
    const verdicts: ImportRowVerdict[] = []

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!

      if (row.parseError) {
        verdicts.push(invalid(row.parseError.code, row.parseError.message))
        continue
      }

      const data = parsedRows[index]!

      if (!data.studentNo || !STUDENT_NO.test(data.studentNo)) {
        verdicts.push(invalid('STUDENT_NO_INVALID', `第 ${row.rowNumber} 行学号格式非法`))
        continue
      }

      if (!data.name) {
        verdicts.push(invalid('NAME_REQUIRED', `第 ${row.rowNumber} 行缺少姓名`))
        continue
      }

      if (!data.email || !EMAIL.test(data.email)) {
        verdicts.push(invalid('EMAIL_INVALID', `第 ${row.rowNumber} 行邮箱格式非法`))
        continue
      }

      if (seen.has(data.studentNo)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行学号在文件内重复`))
        continue
      }

      seen.add(data.studentNo)

      const existingId = existingStudentIds.get(data.studentNo)

      if (existingId) {
        verdicts.push({
          status: 'EXISTING',
          errorCode: null,
          errorMessage: '该学号已存在档案，跳过',
          entityId: existingId,
        })
        continue
      }

      if (data.classCode) {
        const klass = matchClass(data.classCode)

        if (!klass) {
          verdicts.push(
            invalid('CLASS_NOT_FOUND', `第 ${row.rowNumber} 行班级编码未匹配到有效班级`),
          )
          continue
        }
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
    let skippedRows = 0

    // 整批预取启用班级，避免在事务内逐行查询；排序规则与预览校验保持一致
    const client = tx ?? this.prisma
    const activeClasses = await client.organizationUnit.findMany({
      where: { type: 'CLASS', status: 'ACTIVE' },
      select: { id: true, code: true },
    })
    activeClasses.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    const matchClass = (classCode: string) =>
      activeClasses.find((item) => item.code.startsWith(`${classCode}-`)) ?? null

    for (let index = 0; index < rows.length; index += 1) {
      const verdict = verdicts[index]

      if (verdict?.status === 'EXISTING') {
        skippedRows += 1
        continue
      }

      if (verdict?.status !== 'VALID') continue

      const data = readRow(rows[index]!)
      const klass = data.classCode ? matchClass(data.classCode) : null

      await this.profiles.create(
        {
          studentNo: data.studentNo!,
          name: data.name!,
          email: data.email!,
          classId: klass?.id ?? null,
          enrollmentYear: data.enrollmentYear,
          bindingCode: data.bindingCode,
        },
        context.actorUserId,
        tx,
      )

      insertedRows += 1
    }

    return { insertedRows, skippedRows }
  }
}
