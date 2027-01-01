import './fixtures/ensure-test-database.js'
import 'dotenv/config'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { hash } from 'argon2'
import ExcelJS from 'exceljs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../src/app.module.js'
import { configureGlobalEnhancers } from '../src/common/configure-global-enhancers.js'
import { CaptchaService } from '../src/modules/captcha/captcha.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'
import { fakeCaptchaService } from './fixtures/captcha-service.js'

/**
 * 批次学生名单导入端到端测试。
 *
 * 必须针对独立测试数据库运行（不要指向开发库）：
 *   DATABASE_URL="mysql://.../graduation_system_phase4_test" \
 *     npx vitest run --config ./vitest.config.e2e.ts test/student-batch-import.e2e-spec.ts
 */
describe('批次学生名单导入 (e2e)', () => {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const password = 'ImportE2E!123'
  const api = '/api'

  let app: INestApplication
  let prisma: PrismaService

  let schoolToken: string
  let deptToken: string
  let plainToken: string

  let classA1: string
  let classB: string
  let batchId: string

  const studentIds = new Map<string, string>()

  async function createUser(label: string, roleCode?: string, scopeOrgUnitId?: string) {
    const user = await prisma.user.create({
      data: {
        email: `${label}-${suffix}@example.test`,
        passwordHash: await hash(password),
        realName: label,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    if (roleCode) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { code: roleCode },
        select: { id: true },
      })

      await prisma.userRole.create({
        data: {
          userId: user.id,
          roleId: role.id,
          scopeOrgUnitId: scopeOrgUnitId ?? null,
          scopeKey: scopeOrgUnitId ?? 'GLOBAL',
        },
      })
    }

    return user.id
  }

  async function login(identifier: string) {
    const response = await request(app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ identifier, password })

    expect([200, 201]).toContain(response.status)

    return response.body.data.accessToken as string
  }

  async function createOrg(
    code: string,
    name: string,
    type: 'DEPARTMENT' | 'MAJOR' | 'CLASS',
    parentId: string,
  ) {
    const row = await prisma.organizationUnit.create({
      data: {
        code: `I-${code}-${suffix}`,
        name: `${name}-${suffix}`,
        type,
        parentId,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    return row.id
  }

  async function createStudent(
    studentNo: string,
    realName: string,
    classId: string,
    status: 'ACTIVE' | 'DISABLED' = 'ACTIVE',
  ) {
    const userId = await createUser(`stu-${studentNo}`)

    await prisma.user.update({ where: { id: userId }, data: { realName, status } })

    const profile = await prisma.studentProfile.create({
      data: { name: '测试学生', userId, studentNo, classId, createdById: userId },
      select: { id: true },
    })

    studentIds.set(studentNo, profile.id)

    return profile.id
  }

  async function xlsxRoster(rows: Array<Array<string | number | null>>): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('学生名单')

    sheet.addRow(['学号', '姓名', '学院编码', '专业编码', '班级编码'])

    for (const row of rows) sheet.addRow(row)

    const buffer = await workbook.xlsx.writeBuffer()

    return Buffer.from(buffer as ArrayBuffer)
  }

  function previewRequest(batchIdForUpload: string, buffer: Buffer, filename: string) {
    return request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchIdForUpload}/student-imports/preview`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .attach('file', buffer, {
        filename,
        contentType: filename.endsWith('.csv')
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CaptchaService)
      .useValue(fakeCaptchaService)
      .compile()

    app = moduleFixture.createNestApplication()
    configureGlobalEnhancers(app)
    app.setGlobalPrefix('api')
    await app.init()

    prisma = app.get(PrismaService)

    const school = await prisma.organizationUnit.findFirstOrThrow({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    const deptA = await createOrg('DEPT-A', '导入测试学院A', 'DEPARTMENT', school.id)
    const majorA = await createOrg('MAJOR-A', '导入测试专业A', 'MAJOR', deptA)
    classA1 = await createOrg('CLASS-A1', '导入测试班级A1', 'CLASS', majorA)

    const deptB = await createOrg('DEPT-B', '导入测试学院B', 'DEPARTMENT', school.id)
    const majorB = await createOrg('MAJOR-B', '导入测试专业B', 'MAJOR', deptB)
    classB = await createOrg('CLASS-B', '导入测试班级B', 'CLASS', majorB)

    await createUser('school-admin', 'SCHOOL_ADMIN', school.id)
    await createUser('dept-admin', 'DEPARTMENT_ADMIN', deptA)
    await createUser('plain-user')

    schoolToken = await login(`school-admin-${suffix}@example.test`)
    deptToken = await login(`dept-admin-${suffix}@example.test`)
    plainToken = await login(`plain-user-${suffix}@example.test`)

    // 学号保留前导零
    await createStudent(`00${suffix}1`, '张三', classA1)
    await createStudent(`00${suffix}2`, '李四', classA1)
    await createStudent(`00${suffix}3`, '王五', classA1)
    await createStudent(`00${suffix}4`, '赵六', classA1)
    await createStudent(`00${suffix}5`, '钱七', classA1)
    await createStudent(`00${suffix}6`, '孙八', classA1)
    await createStudent(`00${suffix}7`, '周九', classB)
    await createStudent(`00${suffix}8`, '吴十', classA1, 'DISABLED')

    const created = await request(app.getHttpServer())
      .post(`${api}/graduation-batches`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .send({ code: `B-${suffix}`, name: '导入测试批次', academicYear: 2026 })
      .expect(201)

    batchId = created.body.data.id as string
  })

  afterAll(async () => {
    await app.close()
  })

  it('未授权账号无法访问导入接口', async () => {
    await request(app.getHttpServer())
      .get(`${api}/graduation-batches/${batchId}/student-imports/template?format=xlsx`)
      .set({ Authorization: `Bearer ${plainToken}` })
      .expect(403)

    await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/student-imports/preview`)
      .set({ Authorization: `Bearer ${plainToken}` })
      .attach('file', Buffer.from('学号\n1\n'), { filename: 'a.csv' })
      .expect(403)
  })

  it('模板下载返回 xlsx 与 csv', async () => {
    const xlsx = await request(app.getHttpServer())
      .get(`${api}/graduation-batches/${batchId}/student-imports/template?format=xlsx`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(xlsx.headers['content-type']).toContain('spreadsheetml.sheet')
    expect(xlsx.headers['content-disposition']).toContain('attachment')

    const csv = await request(app.getHttpServer())
      .get(`${api}/graduation-batches/${batchId}/student-imports/template?format=csv`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(csv.headers['content-type']).toContain('text/csv')
  })

  it('预览：统计正确、保留物理行号与错误原因，且不暴露 objectKey', async () => {
    // 预先把 006 放进当前批次，用于验证「已存在」跳过
    await prisma.batchStudent.create({
      data: { batchId, studentProfileId: studentIds.get(`00${suffix}6`) as string },
    })

    const buffer = await xlsxRoster([
      [`00${suffix}1`, '张三', null, null, null],
      [`00${suffix}2`, '李四', null, null, null],
      [`00${suffix}3`, '错误姓名', null, null, null],
      [`00${suffix}4`, '赵六', null, null, 'WRONG-CLASS'],
      ['999999', '未注册', null, null, null],
      [`00${suffix}1`, '张三', null, null, null],
      [`00${suffix}6`, '孙八', null, null, null],
      [`00${suffix}8`, '吴十', null, null, null],
      [`00${suffix}7`, '周九', null, null, null],
    ])

    const response = await previewRequest(batchId, buffer, 'roster.xlsx').expect(200)
    const job = response.body.data.job

    expect(job.provider).toBe('LOCAL')
    expect(job.status).toBe('PREVIEWED')
    expect(job.totalRows).toBe(9)
    expect(job.validRows).toBe(3)
    expect(job.existingRows).toBe(1)
    expect(job.invalidRows).toBe(5)
    expect(job.fileSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(response.body.data)).not.toContain('objectKey')

    const rows = await request(app.getHttpServer())
      .get(`${api}/student-batch-imports/${job.id}/rows?page=1&pageSize=50`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    const byRow = new Map<number, { status: string; errorCode: string | null }>(
      rows.body.data.list.map(
        (row: { rowNumber: number; status: string; errorCode: string | null }) => [
          row.rowNumber,
          row,
        ],
      ),
    )

    expect(byRow.get(2)?.status).toBe('VALID')
    expect(byRow.get(3)?.status).toBe('VALID')
    expect(byRow.get(4)?.errorCode).toBe('NAME_MISMATCH')
    expect(byRow.get(5)?.errorCode).toBe('ORG_MISMATCH')
    expect(byRow.get(6)?.errorCode).toBe('STUDENT_NOT_FOUND')
    expect(byRow.get(7)?.errorCode).toBe('DUPLICATE_IN_FILE')
    expect(byRow.get(8)?.status).toBe('EXISTING')
    expect(byRow.get(9)?.errorCode).toBe('STUDENT_ACCOUNT_INACTIVE')
    // 全校范围：其它学院的学生同样允许导入
    expect(byRow.get(10)?.status).toBe('VALID')

    // 错误报告：xlsx，仅包含无效行
    const report = await request(app.getHttpServer())
      .get(`${api}/student-batch-imports/${job.id}/error-report`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
        res.on('end', () => callback(null, Buffer.concat(chunks)))
      })
      .expect(200)

    expect(report.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    const reportBytes = Buffer.from(new Uint8Array(report.body))
    const reportWorkbook = new ExcelJS.Workbook()
    // ExcelJS 4.4 的 d.ts 把入参声明为自定义的 `interface Buffer extends ArrayBuffer`，
    // 与 Node 24 的 Buffer 泛型不兼容；运行时接受 Node Buffer，这里做一次类型桥接。
    await reportWorkbook.xlsx.load(
      reportBytes as unknown as Parameters<typeof reportWorkbook.xlsx.load>[0],
    )
    const reportCells: string[] = []
    reportWorkbook.eachSheet((sheet) => {
      sheet.eachRow((row) => {
        row.eachCell((cell) => reportCells.push(JSON.stringify(cell.value ?? '')))
      })
    })
    const reportText = reportCells.join('\n')
    expect(reportText).toContain('NAME_MISMATCH')
    expect(reportText).toContain('STUDENT_NOT_FOUND')

    // 取消任务并清理临时文件
    const cancelled = await request(app.getHttpServer())
      .post(`${api}/student-batch-imports/${job.id}/cancel`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(cancelled.body.data.status).toBe('CANCELLED')

    const file = await prisma.fileObject.findUnique({ where: { id: job.fileId } })

    expect(file?.status).toBe('DELETED')
  })

  it('院系管理员导入范围外学生被判为 OUT_OF_SCOPE', async () => {
    const buffer = await xlsxRoster([
      [`00${suffix}1`, '张三', null, null, null],
      [`00${suffix}7`, '周九', null, null, null],
    ])

    const response = await request(app.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/student-imports/preview`)
      .set({ Authorization: `Bearer ${deptToken}` })
      .attach('file', buffer, { filename: 'dept.xlsx' })
      .expect(200)

    const rows = await request(app.getHttpServer())
      .get(`${api}/student-batch-imports/${response.body.data.job.id}/rows?page=1&pageSize=20`)
      .set({ Authorization: `Bearer ${deptToken}` })
      .expect(200)

    const codes = rows.body.data.list.map((row: { errorCode: string | null }) => row.errorCode)

    expect(codes).toContain('OUT_OF_SCOPE')

    await request(app.getHttpServer())
      .post(`${api}/student-batch-imports/${response.body.data.job.id}/cancel`)
      .set({ Authorization: `Bearer ${deptToken}` })
      .expect(200)
  })

  it('确认导入：写入批次关系、跳过已存在、清理临时文件、重复确认被拒绝', async () => {
    const buffer = await xlsxRoster([
      [`00${suffix}1`, '张三', null, null, null],
      [`00${suffix}2`, '李四', null, null, null],
      [`00${suffix}6`, '孙八', null, null, null],
      ['999999', '未注册', null, null, null],
    ])

    const preview = await previewRequest(batchId, buffer, 'confirm.xlsx').expect(200)
    const jobId = preview.body.data.job.id as string

    const before = await prisma.batchStudent.count({ where: { batchId } })

    const confirmed = await request(app.getHttpServer())
      .post(`${api}/student-batch-imports/${jobId}/confirm`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(confirmed.body.data.status).toBe('SUCCEEDED')
    expect(confirmed.body.data.insertedRows).toBe(2)
    expect(confirmed.body.data.skippedRows).toBe(1)
    expect(confirmed.body.data.invalidRows).toBe(1)

    const after = await prisma.batchStudent.count({ where: { batchId } })

    expect(after).toBe(before + 2)

    const imported = await prisma.batchStudent.findMany({
      where: { batchId, sourceImportJobId: jobId },
      select: { studentProfileId: true },
    })

    expect(
      imported.map((row) => row.studentProfileId).toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(
      [studentIds.get(`00${suffix}1`), studentIds.get(`00${suffix}2`)].toSorted((a, b) =>
        (a ?? '').localeCompare(b ?? ''),
      ),
    )

    // 导入后临时源文件被清理，任务快照保留
    const detail = await request(app.getHttpServer())
      .get(`${api}/student-batch-imports/${jobId}`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(detail.body.data.status).toBe('SUCCEEDED')
    expect(detail.body.data.provider).toBe('LOCAL')

    const file = await prisma.fileObject.findUnique({ where: { id: detail.body.data.fileId } })

    expect(file?.status).toBe('DELETED')
    expect(file?.provider).toBe('LOCAL')
    expect(file?.sha256).toBe(detail.body.data.fileSha256)

    // 重复确认
    await request(app.getHttpServer())
      .post(`${api}/student-batch-imports/${jobId}/confirm`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(409)
  })

  it('并发确认只有一个成功', async () => {
    const buffer = await xlsxRoster([[`00${suffix}3`, '王五', null, null, null]])
    const preview = await previewRequest(batchId, buffer, 'race.xlsx').expect(200)
    const jobId = preview.body.data.job.id as string

    const results = await Promise.all([
      request(app.getHttpServer())
        .post(`${api}/student-batch-imports/${jobId}/confirm`)
        .set({ Authorization: `Bearer ${schoolToken}` }),
      request(app.getHttpServer())
        .post(`${api}/student-batch-imports/${jobId}/confirm`)
        .set({ Authorization: `Bearer ${schoolToken}` }),
    ])

    const success = results.filter((item) => item.status === 200)
    const conflicts = results.filter((item) => item.status === 409)

    expect(success).toHaveLength(1)
    expect(conflicts).toHaveLength(1)

    const created = await prisma.batchStudent.count({
      where: { batchId, sourceImportJobId: jobId },
    })

    expect(created).toBe(1)
  })

  it('预览后数据变化：确认整体失败且事务回滚', async () => {
    // 另一个仍有效的批次占用学生 004
    const otherBatch = await prisma.graduationBatch.create({
      data: { code: `O-${suffix}`, name: '冲突批次', academicYear: 2025, status: 'ACTIVE' },
      select: { id: true },
    })

    const buffer = await xlsxRoster([
      [`00${suffix}4`, '赵六', null, null, null],
      [`00${suffix}5`, '钱七', null, null, null],
    ])

    const preview = await previewRequest(batchId, buffer, 'stale.xlsx').expect(200)
    const jobId = preview.body.data.job.id as string

    expect(preview.body.data.job.validRows).toBe(2)

    // 预览之后数据发生变化
    await prisma.batchStudent.create({
      data: { batchId: otherBatch.id, studentProfileId: studentIds.get(`00${suffix}4`) as string },
    })

    const before = await prisma.batchStudent.count({ where: { batchId } })

    await request(app.getHttpServer())
      .post(`${api}/student-batch-imports/${jobId}/confirm`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(409)

    const after = await prisma.batchStudent.count({ where: { batchId } })

    expect(after).toBe(before)

    const detail = await request(app.getHttpServer())
      .get(`${api}/student-batch-imports/${jobId}`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(detail.body.data.status).toBe('FAILED')
    expect(detail.body.data.insertedRows).toBe(0)
  })

  it('CSV（BOM + 中文 + 前导零）同样可以预览', async () => {
    const csv = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(`学号,姓名\r\n00${suffix}5,钱七\r\n`, 'utf8'),
    ])

    const preview = await previewRequest(batchId, csv, 'roster.csv').expect(200)

    expect(preview.body.data.job.validRows).toBe(1)
    expect(preview.body.data.rows[0].studentNo).toBe(`00${suffix}5`)

    await request(app.getHttpServer())
      .post(`${api}/student-batch-imports/${preview.body.data.job.id}/cancel`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)
  })

  it('已完成批次不允许导入', async () => {
    const batch = await prisma.graduationBatch.create({
      data: { code: `C-${suffix}`, name: '完成批次', academicYear: 2024 },
      select: { id: true },
    })

    for (const status of ['UPCOMING', 'ACTIVE', 'COMPLETED'] as const) {
      await request(app.getHttpServer())
        .post(`${api}/graduation-batches/${batch.id}/transition`)
        .set({ Authorization: `Bearer ${schoolToken}` })
        .send({ status })
        .expect(201)
    }

    const buffer = await xlsxRoster([[`00${suffix}1`, '张三', null, null, null]])

    await previewRequest(batch.id, buffer, 'closed.xlsx').expect(409)
  })

  it('批次学生名单按组织范围读取', async () => {
    const schoolView = await request(app.getHttpServer())
      .get(`${api}/graduation-batches/${batchId}/students?page=1&pageSize=50`)
      .set({ Authorization: `Bearer ${schoolToken}` })
      .expect(200)

    expect(schoolView.body.data.total).toBeGreaterThan(0)

    const deptView = await request(app.getHttpServer())
      .get(`${api}/graduation-batches/${batchId}/students?page=1&pageSize=50`)
      .set({ Authorization: `Bearer ${deptToken}` })
      .expect(200)

    // 院系管理员只能看到自己学院的学生
    for (const row of deptView.body.data.list) {
      expect(row.departmentName).toBe(`导入测试学院A-${suffix}`)
    }
  })
})
