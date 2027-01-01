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
import { FilesService } from '../src/modules/files/files.service.js'
import { PrismaService } from '../src/prisma/prisma.service.js'
import { fakeCaptchaService } from './fixtures/captcha-service.js'

/**
 * Provider 切换与历史文件读取。
 *
 * 必须针对独立测试数据库运行。第二个应用实例把默认 Provider 切换为 QINIU_S3
 * （使用占位凭证，不访问真实七牛），用于验证「历史 LOCAL 文件仍按自身 provider 读取」。
 */
describe('Provider 切换不影响历史文件读取 (e2e)', () => {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const password = 'SwitchE2E!123'
  const api = '/api'

  let appLocal: INestApplication
  let appQiniu: INestApplication
  let prisma: PrismaService
  let token: string
  let batchId: string

  async function createUser(label: string, roleCode: string, scopeOrgUnitId: string) {
    const user = await prisma.user.create({
      data: {
        email: `${label}-${suffix}@example.test`,
        passwordHash: await hash(password),
        realName: label,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
      select: { id: true },
    })

    await prisma.userRole.create({
      data: { userId: user.id, roleId: role.id, scopeOrgUnitId, scopeKey: scopeOrgUnitId },
    })

    return user.id
  }

  async function buildApp(): Promise<INestApplication> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CaptchaService)
      .useValue(fakeCaptchaService)
      .compile()
    const app = moduleFixture.createNestApplication()

    configureGlobalEnhancers(app)
    app.setGlobalPrefix('api')
    await app.init()

    return app
  }

  beforeAll(async () => {
    process.env['STORAGE_DEFAULT_PROVIDER'] = 'LOCAL'

    appLocal = await buildApp()
    prisma = appLocal.get(PrismaService)

    const school = await prisma.organizationUnit.findFirstOrThrow({
      where: { type: 'SCHOOL', status: 'ACTIVE' },
      select: { id: true },
    })

    const dept = await prisma.organizationUnit.create({
      data: {
        code: `SW-DEPT-${suffix}`,
        name: `切换测试学院-${suffix}`,
        type: 'DEPARTMENT',
        parentId: school.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    const major = await prisma.organizationUnit.create({
      data: {
        code: `SW-MAJOR-${suffix}`,
        name: `切换测试专业-${suffix}`,
        type: 'MAJOR',
        parentId: dept.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    const classUnit = await prisma.organizationUnit.create({
      data: {
        code: `SW-CLASS-${suffix}`,
        name: `切换测试班级-${suffix}`,
        type: 'CLASS',
        parentId: major.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    await createUser('switch-admin', 'SCHOOL_ADMIN', school.id)

    const studentUser = await prisma.user.create({
      data: {
        email: `sw-stu-${suffix}@example.test`,
        passwordHash: await hash(password),
        realName: '切换学生',
        status: 'ACTIVE',
      },
      select: { id: true },
    })

    await prisma.studentProfile.create({
      data: {
        name: '测试学生',
        userId: studentUser.id,
        studentNo: `SW${suffix}`,
        classId: classUnit.id,
      },
    })

    const login = await request(appLocal.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ identifier: `switch-admin-${suffix}@example.test`, password })

    token = login.body.data.accessToken as string

    const batch = await request(appLocal.getHttpServer())
      .post(`${api}/graduation-batches`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ code: `SW-${suffix}`, name: '切换测试批次', academicYear: 2026 })
      .expect(201)

    batchId = batch.body.data.id as string
  })

  afterAll(async () => {
    await appQiniu?.close()
    await appLocal.close()
  })

  it('LOCAL 上传的文件在默认 Provider 切换为 QINIU_S3 后仍可读取', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('学生名单')

    sheet.addRow(['学号', '姓名'])
    sheet.addRow([`SW${suffix}`, '切换学生'])

    const buffer = Buffer.from((await workbook.xlsx.writeBuffer()) as ArrayBuffer)

    const preview = await request(appLocal.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/student-imports/preview`)
      .set({ Authorization: `Bearer ${token}` })
      .attach('file', buffer, {
        filename: 'switch.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      .expect(200)

    const job = preview.body.data.job

    expect(job.provider).toBe('LOCAL')
    expect(job.validRows).toBe(1)

    const file = await prisma.fileObject.findUniqueOrThrow({ where: { id: job.fileId } })

    expect(file.provider).toBe('LOCAL')

    // 切换默认 Provider 为 QINIU_S3（占位凭证，不访问真实七牛）
    process.env['STORAGE_DEFAULT_PROVIDER'] = 'QINIU_S3'
    process.env['QINIU_ACCESS_KEY'] = 'placeholder-ak'
    process.env['QINIU_SECRET_KEY'] = 'placeholder-sk'
    process.env['QINIU_BUCKET'] = 'placeholder-bucket'
    process.env['QINIU_REGION'] = 'cn-south-1'
    process.env['QINIU_ENDPOINT'] = 'https://s3.cn-south-1.qiniucs.com'

    appQiniu = await buildApp()

    const filesService = appQiniu.get(FilesService)
    const { file: readFile, result } = await filesService.openReadStream(file.id, {
      authorize: () => true,
    })

    const chunks: Buffer[] = []

    for await (const chunk of result.stream) chunks.push(Buffer.from(chunk as Buffer))

    expect(readFile.provider).toBe('LOCAL')
    expect(Buffer.concat(chunks).length).toBe(Number(file.sizeBytes))

    // 切换后新上传走 QINIU_S3：占位凭证必然失败，但绝不会静默写入 LOCAL
    const localBefore = await prisma.fileObject.count({
      where: { purpose: 'STUDENT_BATCH_IMPORT_SOURCE', provider: 'LOCAL' },
    })

    const failed = await request(appQiniu.getHttpServer())
      .post(`${api}/graduation-batches/${batchId}/student-imports/preview`)
      .set({ Authorization: `Bearer ${token}` })
      .attach('file', buffer, {
        filename: 'switch-qiniu.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })

    expect(failed.status).toBeGreaterThanOrEqual(400)

    const localAfter = await prisma.fileObject.count({
      where: { purpose: 'STUDENT_BATCH_IMPORT_SOURCE', provider: 'LOCAL' },
    })

    expect(localAfter).toBe(localBefore)
  })
})
