import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../../../prisma/prisma.service.js'
import type { OrganizationService } from '../../rbac/organizations/organization.service.js'
import type { GenericParsedRow } from '../generic-parser.js'
import { OrganizationUnitHandler } from './organization-unit.handler.js'

function makeRow(
  rowNumber: number,
  normalized: Record<string, unknown>,
  parseError: GenericParsedRow['parseError'] = null,
): GenericParsedRow {
  return {
    rowNumber,
    sheetName: 'ORGANIZATION_UNIT',
    raw: {},
    normalized,
    parseError,
  }
}

function createHarness(dbUnits: Array<Record<string, unknown>> = []) {
  const prisma = {
    organizationUnit: {
      findMany: vi.fn(async () => dbUnits),
    },
  }
  const organizationService = {
    create: vi.fn(
      async (input: {
        code: string
        name: string
        type: string
        parentId?: string | null
        sortOrder?: number
        gradeYear?: number | null
      }) => ({
        id: `id-${input.code}`,
        code: input.code,
        name: input.name,
        type: input.type,
      }),
    ),
  }

  const handler = new OrganizationUnitHandler(
    prisma as unknown as PrismaService,
    organizationService as unknown as OrganizationService,
  )

  return { handler, prisma, organizationService }
}

describe('OrganizationUnitHandler', () => {
  it('支持同文件内院系→专业→班级跨行引用，并按层级顺序写入', async () => {
    const { handler, organizationService } = createHarness([
      {
        id: 'school-1',
        code: 'SCHOOL-ROOT',
        name: '示范大学',
        type: 'SCHOOL',
        status: 'ACTIVE',
        parentId: null,
      },
    ])

    // 故意把班级放在前面、院系放在后面，验证乱序也能正确校验和按层级写入
    const rows = [
      makeRow(2, {
        code: 'SE2301',
        name: '软件2301班',
        type: '班级',
        parentCode: 'SE',
        gradeYear: '2023',
        sortOrder: '1',
      }),
      makeRow(3, {
        code: 'SE',
        name: '软件工程',
        type: '专业',
        parentCode: 'CS',
        gradeYear: null,
        sortOrder: '1',
      }),
      makeRow(4, {
        code: 'CS',
        name: '计算机学院',
        type: '院系',
        parentCode: null,
        gradeYear: null,
        sortOrder: '1',
      }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'u1', batchId: null })
    expect(verdicts.every((v) => v.status === 'VALID')).toBe(true)

    const result = await handler.confirm(rows, verdicts, {
      actorUserId: 'u1',
      batchId: null,
      jobId: 'job-1',
    })

    expect(result).toEqual({ insertedRows: 3, skippedRows: 0 })
    expect(organizationService.create.mock.calls.map((c) => c[0].code)).toEqual([
      'CS',
      'SE',
      'SE2301',
    ])
    expect(organizationService.create.mock.calls[0]?.[0].parentId).toBe('school-1')
    expect(organizationService.create.mock.calls[1]?.[0].parentId).toBe('id-CS')
    expect(organizationService.create.mock.calls[2]?.[0].parentId).toBe('id-SE')
    expect(organizationService.create.mock.calls[2]?.[0].gradeYear).toBe(2023)
  })

  it('已存在的编码标记为 EXISTING 跳过，非班级填写学年或跨级挂载标记为 INVALID', async () => {
    const { handler } = createHarness([
      {
        id: 'school-1',
        code: 'SCHOOL-ROOT',
        name: '示范大学',
        type: 'SCHOOL',
        status: 'ACTIVE',
        parentId: null,
      },
      {
        id: 'dept-1',
        code: 'CS',
        name: '计算机学院',
        type: 'DEPARTMENT',
        status: 'ACTIVE',
        parentId: 'school-1',
      },
    ])

    const rows = [
      makeRow(2, { code: 'CS', name: '计算机学院', type: '院系', parentCode: null }),
      makeRow(3, {
        code: 'AI',
        name: '人工智能学院',
        type: '院系',
        parentCode: null,
        gradeYear: '2024',
      }),
      makeRow(4, { code: 'BAD-CLASS', name: '跨级班', type: '班级', parentCode: 'CS' }),
      makeRow(5, { code: 'CS-DUP', name: '计算机学院', type: '院系', parentCode: 'SCHOOL-ROOT' }),
    ]

    const verdicts = await handler.validatePreview(rows, { actorUserId: 'u1', batchId: null })

    expect(verdicts[0]?.status).toBe('EXISTING')
    expect(verdicts[1]?.errorCode).toBe('GRADE_YEAR_NOT_ALLOWED')
    expect(verdicts[2]?.errorCode).toBe('PARENT_TYPE_MISMATCH')
    expect(verdicts[3]?.errorCode).toBe('DUPLICATE_NAME')
  })
})
