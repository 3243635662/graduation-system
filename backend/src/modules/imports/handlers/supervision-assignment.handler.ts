import { Injectable } from '@nestjs/common'

import type { ImportType } from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { SupervisionService } from '../../profiles/supervision.service.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportPreviewContext,
  ImportRowVerdict,
} from '../import-handler.js'

const CODE = /^[A-Za-z0-9_-]{1,32}$/

interface SupervisionRowData {
  studentNo: string | null
  teacherNo: string | null
}

function readRow(row: GenericParsedRow): SupervisionRowData {
  const n = row.normalized

  return {
    studentNo: typeof n['studentNo'] === 'string' ? n['studentNo'].trim() : null,
    teacherNo: typeof n['teacherNo'] === 'string' ? n['teacherNo'].trim() : null,
  }
}

/**
 * 教师—学生指导关系导入。
 *
 * 来源固定记录为 IMPORT：文件不能伪造双方同意，也不允许静默覆盖已生效关系；
 * 所有写入统一调用 SupervisionService。
 */
@Injectable()
export class SupervisionAssignmentHandler implements ImportHandler {
  readonly type: ImportType = 'SUPERVISION_ASSIGNMENT'
  readonly requiresBatch = true

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'studentNo', header: '学号', required: true },
    { key: 'teacherNo', header: '教师工号', required: true },
  ]

  readonly guideLines = [
    '必须选择毕业批次；学生需已参与该批次，教师需在职',
    '导入来源固定为 IMPORT，不能通过文件伪造双向选择同意',
    '同一学生同一批次已有主指导教师时该行判为无效，不会静默覆盖',
    '需要改派请走指导关系改派接口，旧关系会写入历史',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly supervision: SupervisionService,
  ) {}

  async validatePreview(
    rows: GenericParsedRow[],
    context: ImportPreviewContext,
  ): Promise<ImportRowVerdict[]> {
    if (!context.batchId) {
      return rows.map(() => ({
        status: 'INVALID' as const,
        errorCode: 'BATCH_REQUIRED',
        errorMessage: '指导关系导入必须指定毕业批次',
        entityId: null,
      }))
    }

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

      if (!data.studentNo || !CODE.test(data.studentNo)) {
        verdicts.push(invalid('STUDENT_NO_INVALID', `第 ${row.rowNumber} 行学号格式非法`))
        continue
      }

      if (!data.teacherNo || !CODE.test(data.teacherNo)) {
        verdicts.push(invalid('TEACHER_NO_INVALID', `第 ${row.rowNumber} 行教师工号格式非法`))
        continue
      }

      const key = `${data.studentNo}:${data.teacherNo}`

      if (seen.has(key)) {
        verdicts.push(invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行指导关系在文件内重复`))
        continue
      }

      seen.add(key)

      const student = await this.prisma.studentProfile.findUnique({
        where: { studentNo: data.studentNo },
        select: { id: true },
      })
      const teacher = await this.prisma.teacherProfile.findUnique({
        where: { teacherNo: data.teacherNo },
        select: { id: true },
      })

      if (!student) {
        verdicts.push(invalid('STUDENT_NOT_FOUND', `第 ${row.rowNumber} 行学号未匹配到学生档案`))
        continue
      }

      if (!teacher) {
        verdicts.push(
          invalid('TEACHER_NOT_FOUND', `第 ${row.rowNumber} 行教师工号未匹配到教师档案`),
        )
        continue
      }

      const participation = await this.prisma.batchStudent.findUnique({
        where: {
          batchId_studentProfileId: {
            batchId: context.batchId,
            studentProfileId: student.id,
          },
        },
        select: { id: true },
      })

      if (!participation) {
        verdicts.push(invalid('STUDENT_NOT_IN_BATCH', `第 ${row.rowNumber} 行学生未参与该批次`))
        continue
      }

      const existing = await this.prisma.supervisionAssignment.findFirst({
        where: { studentProfileId: student.id, batchId: context.batchId, isPrimary: true },
        select: { id: true },
      })

      if (existing) {
        verdicts.push(
          invalid('PRIMARY_CONFLICT', `第 ${row.rowNumber} 行学生已有主指导教师，不会覆盖`),
        )
        continue
      }

      verdicts.push({
        status: 'VALID',
        errorCode: null,
        errorMessage: null,
        entityId: student.id,
      })
    }

    return verdicts
  }

  async confirm(
    rows: GenericParsedRow[],
    verdicts: ImportRowVerdict[],
    context: ImportConfirmContext,
  ): Promise<ImportConfirmResult> {
    if (!context.batchId) {
      return { insertedRows: 0, skippedRows: rows.length }
    }

    let insertedRows = 0

    for (let index = 0; index < rows.length; index += 1) {
      if (verdicts[index]?.status !== 'VALID') continue

      const data = readRow(rows[index]!)
      const [student, teacher] = await Promise.all([
        this.prisma.studentProfile.findUniqueOrThrow({
          where: { studentNo: data.studentNo! },
          select: { id: true },
        }),
        this.prisma.teacherProfile.findUniqueOrThrow({
          where: { teacherNo: data.teacherNo! },
          select: { id: true },
        }),
      ])

      await this.supervision.assign(
        {
          studentProfileId: student.id,
          teacherProfileId: teacher.id,
          batchId: context.batchId,
          isPrimary: true,
          source: 'IMPORT',
        },
        context.actorUserId,
      )

      insertedRows += 1
    }

    return { insertedRows, skippedRows: rows.length - insertedRows }
  }
}
