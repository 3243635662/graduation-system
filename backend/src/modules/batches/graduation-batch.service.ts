import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'

import type { GraduationBatchStatus } from '../../../generated/prisma/client.js'
import type { GraduationBatchModel } from '../../../generated/prisma/models.js'
import { paginate } from '../../common/utils/pagination.util.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { IMPORTABLE_BATCH_STATUSES } from '../imports/import.constants.js'
import type {
  CreateGraduationBatchBody,
  GraduationBatchListQuery,
} from './graduation-batch.schema.js'

/** 批次状态只能按固定顺序前进，不允许跳级或回退 */
const ALLOWED_TRANSITIONS: Readonly<
  Record<GraduationBatchStatus, readonly GraduationBatchStatus[]>
> = {
  DRAFT: ['UPCOMING'],
  UPCOMING: ['ACTIVE'],
  ACTIVE: ['COMPLETED'],
  COMPLETED: ['ARCHIVED'],
  ARCHIVED: [],
}

export interface GraduationBatchItem {
  id: string
  code: string
  name: string
  academicYear: number
  status: GraduationBatchStatus
  startAt: string | null
  endAt: string | null
  studentCount: number
  createdAt: string
}

export interface GraduationBatchDetail extends GraduationBatchItem {
  importable: boolean
  activeStudentCount: number
}

export interface BatchStudentItem {
  id: string
  studentProfileId: string
  studentNo: string
  realName: string
  classId: string | null
  className: string | null
  classCode: string | null
  majorName: string | null
  departmentName: string | null
  status: 'ACTIVE' | 'WITHDRAWN' | 'COMPLETED'
  joinedAt: string
}

export interface BatchStudentListParams {
  batchId: string
  page: number
  pageSize: number
  /** 允许的班级范围；null 表示不限制 */
  classIds: string[] | null
  keyword?: string
  studentNo?: string
  realName?: string
  departmentId?: string
  majorId?: string
  classId?: string
}

function isImportable(status: GraduationBatchStatus): boolean {
  return (IMPORTABLE_BATCH_STATUSES as readonly string[]).includes(status)
}

@Injectable()
export class GraduationBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: GraduationBatchListQuery): Promise<{
    list: GraduationBatchItem[]
    total: number
    page: number
    pageSize: number
    pageCount: number
  }> {
    const where = {
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.keyword === undefined
        ? {}
        : {
            OR: [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }],
          }),
    }

    const result = await paginate(
      query,
      (args) =>
        this.prisma.graduationBatch.findMany({
          where,
          orderBy: [{ academicYear: 'desc' }, { createdAt: 'desc' }],
          include: { _count: { select: { students: true } } },
          ...args,
        }),
      () => this.prisma.graduationBatch.count({ where }),
    )

    return {
      ...result,
      list: result.list.map((row) => this.toItem(row, row._count.students)),
    }
  }

  async create(input: CreateGraduationBatchBody, actorId: string): Promise<GraduationBatchItem> {
    if (input.startAt && input.endAt && new Date(input.startAt) > new Date(input.endAt)) {
      throw new BadRequestException('批次开始时间不能晚于结束时间')
    }

    try {
      const batch = await this.prisma.graduationBatch.create({
        data: {
          code: input.code,
          name: input.name,
          academicYear: input.academicYear,
          startAt:
            input.startAt === null || input.startAt === undefined ? null : new Date(input.startAt),
          endAt: input.endAt === null || input.endAt === undefined ? null : new Date(input.endAt),
          createdById: actorId,
        },
      })

      await this.audit.record({
        actor: { type: 'USER', userId: actorId },
        action: 'graduation.batch.create',
        targetType: 'GRADUATION_BATCH',
        targetId: batch.id,
        after: { code: batch.code, name: batch.name, academicYear: batch.academicYear },
      })

      return this.toItem(batch, 0)
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('批次编码已存在')
      }

      throw error
    }
  }

  async findById(id: string): Promise<GraduationBatchModel> {
    const batch = await this.prisma.graduationBatch.findUnique({ where: { id } })

    if (batch === null) throw new NotFoundException('毕业批次不存在')

    return batch
  }

  async findDetail(id: string): Promise<GraduationBatchDetail> {
    const batch = await this.findById(id)

    const [total, active] = await Promise.all([
      this.prisma.batchStudent.count({ where: { batchId: id } }),
      this.prisma.batchStudent.count({ where: { batchId: id, status: 'ACTIVE' } }),
    ])

    return {
      ...this.toItem(batch, total),
      importable: isImportable(batch.status),
      activeStudentCount: active,
    }
  }

  async transition(
    id: string,
    status: GraduationBatchStatus,
    actorId: string,
  ): Promise<GraduationBatchItem> {
    const batch = await this.findById(id)
    const allowed = ALLOWED_TRANSITIONS[batch.status]

    if (!allowed.includes(status)) {
      throw new ConflictException(`批次状态不能从 ${batch.status} 流转为 ${status}`)
    }

    const updated = await this.prisma.graduationBatch.update({
      where: { id },
      data: { status },
    })

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'graduation.batch.transition',
      targetType: 'GRADUATION_BATCH',
      targetId: id,
      before: { status: batch.status },
      after: { status },
    })

    const total = await this.prisma.batchStudent.count({ where: { batchId: id } })

    return this.toItem(updated, total)
  }

  /** 批次必须处于可导入状态；归档与已完成批次只读 */
  async assertImportable(id: string): Promise<GraduationBatchModel> {
    const batch = await this.findById(id)

    if (!isImportable(batch.status)) {
      throw new ConflictException(`批次当前状态 ${batch.status} 不允许导入学生名单`)
    }

    return batch
  }

  async listStudents(params: BatchStudentListParams) {
    const where = {
      batchId: params.batchId,
      studentProfile: {
        ...(params.classIds === null ? {} : { classId: { in: params.classIds } }),
        ...(params.studentNo === undefined ? {} : { studentNo: params.studentNo }),
        ...(params.realName === undefined
          ? {}
          : { user: { realName: { contains: params.realName } } }),
        ...(params.classId === undefined ? {} : { classId: params.classId }),
        ...(params.majorId === undefined || params.classId !== undefined
          ? {}
          : { class: { parentId: params.majorId } }),
        ...(params.departmentId === undefined ||
        params.classId !== undefined ||
        params.majorId !== undefined
          ? {}
          : { class: { parent: { parentId: params.departmentId } } }),
        ...(params.keyword === undefined
          ? {}
          : {
              OR: [
                { studentNo: { contains: params.keyword } },
                { user: { realName: { contains: params.keyword } } },
              ],
            }),
      },
    }

    const result = await paginate(
      { page: params.page, pageSize: params.pageSize },
      (args) =>
        this.prisma.batchStudent.findMany({
          where,
          orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
          include: {
            studentProfile: {
              include: {
                user: { select: { realName: true } },
                class: { include: { parent: { include: { parent: true } } } },
              },
            },
          },
          ...args,
        }),
      () => this.prisma.batchStudent.count({ where }),
    )

    return { ...result, list: result.list.map(toBatchStudentItem) }
  }

  private toItem(batch: GraduationBatchModel, studentCount: number): GraduationBatchItem {
    return {
      id: batch.id,
      code: batch.code,
      name: batch.name,
      academicYear: batch.academicYear,
      status: batch.status,
      startAt: batch.startAt?.toISOString() ?? null,
      endAt: batch.endAt?.toISOString() ?? null,
      studentCount,
      createdAt: batch.createdAt.toISOString(),
    }
  }
}

function toBatchStudentItem(row: {
  id: string
  studentProfileId: string
  status: 'ACTIVE' | 'WITHDRAWN' | 'COMPLETED'
  joinedAt: Date
  studentProfile: {
    studentNo: string
    user: { realName: string }
    class: {
      id: string
      name: string
      code: string
      parent: { name: string; parent: { name: string } | null } | null
    } | null
  }
}): BatchStudentItem {
  const classUnit = row.studentProfile.class
  const major = classUnit?.parent ?? null
  const department = major?.parent ?? null

  return {
    id: row.id,
    studentProfileId: row.studentProfileId,
    studentNo: row.studentProfile.studentNo,
    realName: row.studentProfile.user.realName,
    classId: classUnit?.id ?? null,
    className: classUnit?.name ?? null,
    classCode: classUnit?.code ?? null,
    majorName: major?.name ?? null,
    departmentName: department?.name ?? null,
    status: row.status,
    joinedAt: row.joinedAt.toISOString(),
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false

  const code = Reflect.get(error, 'code')

  return code === 'P2002'
}
