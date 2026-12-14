import { Injectable } from '@nestjs/common'

import type { ImportType, OrganizationType, Prisma } from '../../../../generated/prisma/client.js'
import { PrismaService } from '../../../prisma/prisma.service.js'
import { OrganizationService } from '../../rbac/organizations/organization.service.js'
import { ORGANIZATION_PARENT_TYPE } from '../../rbac/organizations/organization.types.js'
import type { GenericParsedRow, ImportColumnDefinition } from '../generic-parser.js'
import type {
  ImportConfirmContext,
  ImportConfirmResult,
  ImportHandler,
  ImportPreviewContext,
  ImportRowVerdict,
} from '../import-handler.js'

const ORG_CODE_REGEX = /^[A-Za-z0-9_-]{1,64}$/
const TYPE_LEVEL_ORDER: readonly OrganizationType[] = ['SCHOOL', 'DEPARTMENT', 'MAJOR', 'CLASS']

const TYPE_LABELS: Readonly<Record<string, OrganizationType>> = {
  学校: 'SCHOOL',
  院系: 'DEPARTMENT',
  学院: 'DEPARTMENT',
  专业: 'MAJOR',
  班级: 'CLASS',
  SCHOOL: 'SCHOOL',
  DEPARTMENT: 'DEPARTMENT',
  MAJOR: 'MAJOR',
  CLASS: 'CLASS',
}

const TYPE_CHINESE: Readonly<Record<OrganizationType, string>> = {
  SCHOOL: '学校',
  DEPARTMENT: '院系',
  MAJOR: '专业',
  CLASS: '班级',
}

interface OrgRowData {
  code: string | null
  name: string | null
  rawType: string | null
  type: OrganizationType | null
  parentCode: string | null
  gradeYear: number | null
  rawGradeYear: string | null
  sortOrder: number | null
  rawSortOrder: string | null
}

function readText(normalized: Record<string, unknown>, key: string): string | null {
  const value = normalized[key]

  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number') return String(value)

  return null
}

function parseOptionalInt(raw: string | null): number | null {
  if (!raw) return null

  const parsed = Number(raw)

  return Number.isInteger(parsed) ? parsed : Number.NaN
}

function readRow(row: GenericParsedRow): OrgRowData {
  const n = row.normalized
  const rawType = readText(n, 'type')
  const rawGradeYear = readText(n, 'gradeYear')
  const rawSortOrder = readText(n, 'sortOrder')

  return {
    code: readText(n, 'code'),
    name: readText(n, 'name'),
    rawType,
    type: rawType ? (TYPE_LABELS[rawType] ?? TYPE_LABELS[rawType.toUpperCase()] ?? null) : null,
    parentCode: readText(n, 'parentCode'),
    gradeYear: parseOptionalInt(rawGradeYear),
    rawGradeYear,
    sortOrder: parseOptionalInt(rawSortOrder),
    rawSortOrder,
  }
}

function invalid(errorCode: string, errorMessage: string): ImportRowVerdict {
  return { status: 'INVALID', errorCode, errorMessage, entityId: null }
}

/**
 * 组织架构（学校 / 院系 / 专业 / 班级）批量导入。
 *
 * - 支持同文件内跨行引用上级编码（按 SCHOOL → DEPARTMENT → MAJOR → CLASS 顺序校验与写入）；
 * - 院系若留空上级编码，默认挂载到当前启用的学校根节点；
 * - 写入统一调用 OrganizationService.create，遵循全部层级、锁与审计规则。
 */
@Injectable()
export class OrganizationUnitHandler implements ImportHandler {
  readonly type: ImportType = 'ORGANIZATION_UNIT'
  readonly requiresBatch = false

  readonly columns: readonly ImportColumnDefinition[] = [
    { key: 'code', header: '组织编码', aliases: ['编码', 'code'], required: true },
    { key: 'name', header: '组织名称', aliases: ['名称', 'name'], required: true },
    { key: 'type', header: '组织类型', aliases: ['类型', 'type'], required: true },
    { key: 'parentCode', header: '上级编码', aliases: ['上级组织编码', '父级编码', 'parentCode'] },
    { key: 'gradeYear', header: '入学年份', aliases: ['届别', 'gradeYear'] },
    { key: 'sortOrder', header: '排序', aliases: ['排序号', 'sortOrder'] },
  ]

  readonly guideLines = [
    '组织类型填写：学校 / 院系 / 专业 / 班级（支持对应英文枚举）',
    '组织编码全局唯一，仅允许字母、数字、下划线和短横线，最长 64 位',
    '层级约束：学校（无上级）→ 院系（上级为学校，留空默认挂学校根）→ 专业（上级为院系）→ 班级（上级为专业）',
    '入学年份仅班级可填写（2000-2100 的整数），其他类型请留空',
    '同一文件内支持同时导入院系及其下属专业、班级，系统将按层级顺序自动创建',
  ]

  constructor(
    private readonly prisma: PrismaService,
    private readonly organizationService: OrganizationService,
  ) {}

  dedupeKey(row: GenericParsedRow): string | null {
    return readRow(row).code
  }

  async validatePreview(
    rows: GenericParsedRow[],
    _context: ImportPreviewContext,
  ): Promise<ImportRowVerdict[]> {
    const dbUnits = await this.prisma.organizationUnit.findMany({
      select: { id: true, code: true, name: true, type: true, status: true, parentId: true },
    })

    const dbByCode = new Map(dbUnits.map((unit) => [unit.code, unit]))
    const dbById = new Map(dbUnits.map((unit) => [unit.id, unit]))
    const dbSchool = dbUnits.find((unit) => unit.type === 'SCHOOL') ?? null
    const dbNameKeys = new Set(
      dbUnits.map((unit) => `${unit.parentId ?? '__ROOT__'}::${unit.name}`),
    )

    const verdicts: Array<ImportRowVerdict | null> = rows.map(() => null)
    const parsedRows = rows.map(readRow)
    const seenCodes = new Set<string>()
    const candidateByCode = new Map<string, { index: number; data: OrgRowData }>()

    let activeSchoolCode: string | null = dbSchool?.status === 'ACTIVE' ? dbSchool.code : null
    let hasSchoolInDbOrFile = dbSchool !== null

    // 第一轮：基础字段、格式、文件内重复编码与库中已存在判定
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!
      const data = parsedRows[index]!

      if (row.parseError) {
        verdicts[index] = invalid(row.parseError.code, row.parseError.message)
        continue
      }

      if (!data.code || !ORG_CODE_REGEX.test(data.code)) {
        verdicts[index] = invalid(
          'ORG_CODE_INVALID',
          `第 ${row.rowNumber} 行组织编码非法（仅允许字母、数字、下划线和短横线，最长 64 位）`,
        )
        continue
      }

      if (!data.name || data.name.length > 100) {
        verdicts[index] = invalid(
          'ORG_NAME_INVALID',
          `第 ${row.rowNumber} 行组织名称不能为空且不超过 100 字`,
        )
        continue
      }

      if (!data.type) {
        verdicts[index] = invalid(
          'ORG_TYPE_INVALID',
          `第 ${row.rowNumber} 行组织类型无效（请填写：学校 / 院系 / 专业 / 班级）`,
        )
        continue
      }

      if (data.rawGradeYear && Number.isNaN(data.gradeYear)) {
        verdicts[index] = invalid('GRADE_YEAR_INVALID', `第 ${row.rowNumber} 行入学年份必须为整数`)
        continue
      }

      if (data.type !== 'CLASS' && data.gradeYear !== null) {
        verdicts[index] = invalid(
          'GRADE_YEAR_NOT_ALLOWED',
          `第 ${row.rowNumber} 行只有班级可以设置入学年份`,
        )
        continue
      }

      if (data.gradeYear !== null && (data.gradeYear < 2000 || data.gradeYear > 2100)) {
        verdicts[index] = invalid(
          'GRADE_YEAR_INVALID',
          `第 ${row.rowNumber} 行入学年份应在 2000-2100 之间`,
        )
        continue
      }

      if (
        data.rawSortOrder &&
        (Number.isNaN(data.sortOrder) || data.sortOrder! < 0 || data.sortOrder! > 9999)
      ) {
        verdicts[index] = invalid(
          'SORT_ORDER_INVALID',
          `第 ${row.rowNumber} 行排序号应为 0-9999 的整数`,
        )
        continue
      }

      if (seenCodes.has(data.code)) {
        verdicts[index] = invalid('DUPLICATE_IN_FILE', `第 ${row.rowNumber} 行组织编码在文件内重复`)
        continue
      }

      seenCodes.add(data.code)

      const existing = dbByCode.get(data.code)
      if (existing) {
        verdicts[index] = {
          status: 'EXISTING',
          errorCode: null,
          errorMessage: '该组织编码已存在，跳过',
          entityId: existing.id,
        }
        continue
      }

      if (data.type === 'SCHOOL') {
        if (data.parentCode) {
          verdicts[index] = invalid(
            'SCHOOL_PARENT_FORBIDDEN',
            `第 ${row.rowNumber} 行学校节点不允许指定上级编码`,
          )
          continue
        }
        if (hasSchoolInDbOrFile) {
          verdicts[index] = invalid(
            'SCHOOL_ALREADY_EXISTS',
            `第 ${row.rowNumber} 行系统仅允许存在一个学校根节点`,
          )
          continue
        }
        hasSchoolInDbOrFile = true
        activeSchoolCode = data.code
      }

      candidateByCode.set(data.code, { index, data })
    }

    // 第二轮：按层级（SCHOOL → DEPARTMENT → MAJOR → CLASS）校验父级与同级重名
    const fileValidNodes = new Map<string, { type: OrganizationType; status: 'ACTIVE' }>()
    const fileNameKeys = new Set<string>()

    for (const level of TYPE_LEVEL_ORDER) {
      for (const [code, { index, data }] of candidateByCode.entries()) {
        if (data.type !== level || verdicts[index] !== null) continue

        const rowNumber = rows[index]!.rowNumber
        const expectedParentType = ORGANIZATION_PARENT_TYPE[level]

        if (expectedParentType === null) {
          // SCHOOL 根名称唯一性校验
          const rootNameKey = `__ROOT__::${data.name}`
          if (dbNameKeys.has(rootNameKey) || fileNameKeys.has(rootNameKey)) {
            verdicts[index] = invalid(
              'DUPLICATE_NAME',
              `第 ${rowNumber} 行同一上级下已存在相同名称`,
            )
            continue
          }
          fileNameKeys.add(rootNameKey)
          fileValidNodes.set(code, { type: level, status: 'ACTIVE' })
          verdicts[index] = { status: 'VALID', errorCode: null, errorMessage: null, entityId: null }
          continue
        }

        const effectiveParentCode =
          data.parentCode ?? (level === 'DEPARTMENT' ? activeSchoolCode : null)

        if (!effectiveParentCode) {
          verdicts[index] = invalid(
            'PARENT_REQUIRED',
            `第 ${rowNumber} 行缺少上级${TYPE_CHINESE[expectedParentType]}编码`,
          )
          continue
        }

        const dbParent = dbByCode.get(effectiveParentCode)
        const fileParent = fileValidNodes.get(effectiveParentCode)
        const parentType = dbParent?.type ?? fileParent?.type ?? null
        const parentStatus = dbParent?.status ?? fileParent?.status ?? null

        if (!parentType) {
          verdicts[index] = invalid(
            'PARENT_NOT_FOUND',
            `第 ${rowNumber} 行上级编码「${effectiveParentCode}」不存在`,
          )
          continue
        }

        if (parentStatus !== 'ACTIVE') {
          verdicts[index] = invalid(
            'PARENT_DISABLED',
            `第 ${rowNumber} 行上级组织「${effectiveParentCode}」已停用，无法挂载子节点`,
          )
          continue
        }

        if (parentType !== expectedParentType) {
          verdicts[index] = invalid(
            'PARENT_TYPE_MISMATCH',
            `第 ${rowNumber} 行${TYPE_CHINESE[level]}必须挂载在${TYPE_CHINESE[expectedParentType]}下（当前上级为${TYPE_CHINESE[parentType]}）`,
          )
          continue
        }

        const parentKey = dbParent ? dbParent.id : `FILE:${effectiveParentCode}`
        const nameKey = `${parentKey}::${data.name}`

        // 若是挂载在库中已有节点下，用 dbParent.id 查 dbNameKeys
        const dbCollision = dbParent ? dbNameKeys.has(`${dbParent.id}::${data.name}`) : false

        if (dbCollision || fileNameKeys.has(nameKey)) {
          verdicts[index] = invalid(
            'DUPLICATE_NAME',
            `第 ${rowNumber} 行上级组织「${dbById.get(dbParent?.id ?? '')?.name ?? effectiveParentCode}」下已存在同名节点`,
          )
          continue
        }

        fileNameKeys.add(nameKey)
        fileValidNodes.set(code, { type: level, status: 'ACTIVE' })
        verdicts[index] = { status: 'VALID', errorCode: null, errorMessage: null, entityId: null }
      }
    }

    return verdicts.map((verdict) => verdict ?? invalid('VALIDATION_FAILED', '组织数据校验未通过'))
  }

  async confirm(
    rows: GenericParsedRow[],
    verdicts: ImportRowVerdict[],
    context: ImportConfirmContext,
    tx?: Prisma.TransactionClient,
  ): Promise<ImportConfirmResult> {
    const existingUnits = await this.prisma.organizationUnit.findMany({
      select: { id: true, code: true, type: true, status: true },
    })

    const codeToId = new Map(existingUnits.map((unit) => [unit.code, unit.id]))
    const activeSchool = existingUnits.find(
      (unit) => unit.type === 'SCHOOL' && unit.status === 'ACTIVE',
    )
    let schoolId = activeSchool?.id ?? null

    let insertedRows = 0

    // 按层级顺序写入，确保同文件内父级先于子级落库
    for (const level of TYPE_LEVEL_ORDER) {
      for (let index = 0; index < rows.length; index += 1) {
        if (verdicts[index]?.status !== 'VALID') continue

        const data = readRow(rows[index]!)
        if (data.type !== level) continue

        let parentId: string | null = null

        if (level !== 'SCHOOL') {
          if (data.parentCode) {
            parentId = codeToId.get(data.parentCode) ?? null
          } else if (level === 'DEPARTMENT') {
            parentId = schoolId
          }

          if (!parentId) continue
        }

        const created = await this.organizationService.create(
          {
            code: data.code!,
            name: data.name!,
            type: level,
            parentId,
            sortOrder: data.sortOrder ?? 0,
            gradeYear: level === 'CLASS' ? data.gradeYear : undefined,
          },
          context.actorUserId,
          tx,
        )

        codeToId.set(created.code, created.id)
        if (level === 'SCHOOL') schoolId = created.id
        insertedRows += 1
      }
    }

    return { insertedRows, skippedRows: rows.length - insertedRows }
  }
}
