import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { DEFAULT_MENU_CACHE_KEY_PREFIX, buildMenuCacheVersionKey } from '@graduation/shared'
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import * as argon2 from 'argon2'
import { createClient } from 'redis'

import { PrismaClient } from '../generated/prisma/client.js'

/**
 * 一次性测试数据集：清空业务数据（保留超管与系统角色/菜单/权限），
 * 重建指定学校、院系、专业、班级、四届学生、教职工与毕业批次，
 * 并生成四份可直接导入的 CSV 文件。
 */
if (process.env['RESET_TEST_DATA_CONFIRM'] !== 'true') {
  throw new Error(
    '拒绝执行：该脚本会清空所有业务数据。请显式设置 RESET_TEST_DATA_CONFIRM=true 后再运行。',
  )
}

const databaseUrl = process.env['DATABASE_URL']
const superAdminEmail = process.env['SUPER_ADMIN_EMAIL']?.trim()

if (!databaseUrl || !superAdminEmail) {
  throw new Error('缺少 DATABASE_URL 或 SUPER_ADMIN_EMAIL 环境变量')
}

const MINIMAL_MODE = process.env['MINIMAL_MODE'] === 'true'
const SCHOOL_NAME = '江西财经大学现代经济管理学院（学校）'
const SCHOOL_CODE = 'SCHOOL-ROOT'
const PASSWORD = 'Demo@2026'
const GRADES = [2023, 2024, 2025, 2026] as const
const STUDENTS_PER_GRADE = 300
const CLASSES_PER_MAJOR_PER_GRADE = 2

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) })

const DEPARTMENTS = [
  { code: 'ACCT', name: '会计学院' },
  { code: 'FIN', name: '金融学院' },
  { code: 'ECON', name: '经济学院' },
  { code: 'MGT', name: '管理学院' },
  { code: 'INFO', name: '信息学院' },
  { code: 'LAW', name: '文法学院' },
] as const

const MAJORS = [
  { code: 'ACCT-ACCT', name: '会计学', department: 'ACCT' },
  { code: 'ACCT-CMA', name: '财务管理', department: 'ACCT' },
  { code: 'FIN-FIN', name: '金融学', department: 'FIN' },
  { code: 'FIN-INS', name: '保险学', department: 'FIN' },
  { code: 'ECON-ECON', name: '经济学', department: 'ECON' },
  { code: 'ECON-TE', name: '国际经济与贸易', department: 'ECON' },
  { code: 'MGT-BM', name: '工商管理', department: 'MGT' },
  { code: 'MGT-HR', name: '人力资源管理', department: 'MGT' },
  { code: 'INFO-CS', name: '计算机科学与技术', department: 'INFO' },
  { code: 'INFO-SE', name: '软件工程', department: 'INFO' },
  { code: 'LAW-LAW', name: '法学', department: 'LAW' },
  { code: 'LAW-ADM', name: '行政管理', department: 'LAW' },
] as const

const SURNAMES = [
  '王',
  '李',
  '张',
  '刘',
  '陈',
  '杨',
  '赵',
  '黄',
  '周',
  '吴',
  '徐',
  '孙',
  '胡',
  '朱',
  '高',
  '林',
  '何',
  '郭',
  '马',
  '罗',
  '梁',
  '宋',
  '郑',
  '谢',
]
const GIVEN_NAMES = [
  '子涵',
  '雨萱',
  '浩然',
  '思远',
  '嘉怡',
  '一鸣',
  '欣妍',
  '宇轩',
  '佳宁',
  '梓涵',
  '明哲',
  '诗涵',
  '文博',
  '晨曦',
  '若彤',
  '俊杰',
  '静怡',
  '致远',
  '可欣',
  '天佑',
]

const REALISTIC_NAMES = [
  '王浩然',
  '李欣妍',
  '张思远',
  '陈嘉怡',
  '刘一鸣',
  '赵静怡',
  '黄文博',
  '周雨萱',
]

function pickName(index: number): string {
  return `${SURNAMES[index % SURNAMES.length]}${GIVEN_NAMES[(index * 7) % GIVEN_NAMES.length]}`
}

function classCodeFor(majorCode: string, grade: number, slot: number): string {
  const year = String(grade).slice(2)

  return `${majorCode}-${year}${String(slot + 1).padStart(2, '0')}`
}

function csv(
  headers: readonly string[],
  rows: readonly (readonly (string | number | null)[])[],
): string {
  const escape = (value: string | number | null): string => {
    const text = value === null ? '' : String(value)

    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }

  return [headers.map(escape).join(','), ...rows.map((row) => row.map(escape).join(','))].join(
    '\r\n',
  )
}

async function resetBusinessData(): Promise<string> {
  const admin = await prisma.user.findUnique({
    where: { email: superAdminEmail },
    select: { id: true },
  })

  if (!admin) throw new Error(`未找到需要保留的超级管理员账号：${superAdminEmail}`)

  await prisma.$transaction(
    async (tx) => {
      await tx.auditLog.deleteMany()
      await tx.authSession.deleteMany()
      await tx.supervisionAssignmentHistory.deleteMany()
      await tx.supervisionAssignment.deleteMany()
      await tx.coordinatorQualificationOverride.deleteMany()
      await tx.studentClassTransfer.deleteMany()
      await tx.teacherClassDuty.deleteMany()
      await tx.counselorClassAssignment.deleteMany()
      await tx.importRow.deleteMany()
      await tx.importJob.deleteMany()
      await tx.batchStudent.deleteMany()
      await tx.graduationBatch.deleteMany()
      await tx.fileObject.deleteMany()
      await tx.studentProfile.deleteMany()
      await tx.teacherProfile.deleteMany()
      await tx.personnelProfile.deleteMany()
      await tx.userRoleHistory.deleteMany()
      await tx.userRole.deleteMany()
      await tx.user.deleteMany({ where: { id: { not: admin.id } } })
      await tx.organizationUnit.deleteMany({ where: { type: 'CLASS' } })
      await tx.organizationUnit.deleteMany({ where: { type: 'MAJOR' } })
      await tx.organizationUnit.deleteMany({ where: { type: 'DEPARTMENT' } })
      await tx.organizationUnit.deleteMany({ where: { type: 'SCHOOL' } })
    },
    { maxWait: 10_000, timeout: 120_000 },
  )

  return admin.id
}

function runBaseSeed(): void {
  execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, SCHOOL_NAME, SCHOOL_CODE },
    stdio: 'inherit',
  })
}

interface OrgIds {
  schoolId: string
  departmentIds: Map<string, string>
  majorIds: Map<string, string>
  classIds: Map<string, string>
}

async function buildOrganizationTree(adminId: string): Promise<OrgIds> {
  const school = await prisma.organizationUnit.findFirst({
    where: { type: 'SCHOOL' },
    select: { id: true },
  })

  if (!school) throw new Error('基础 seed 未创建学校根节点')

  await prisma.organizationUnit.update({
    where: { id: school.id },
    data: { name: SCHOOL_NAME, code: SCHOOL_CODE },
  })

  const departmentIds = new Map<string, string>()
  const majorIds = new Map<string, string>()
  const classIds = new Map<string, string>()

  await prisma.$transaction(async (tx) => {
    for (let index = 0; index < DEPARTMENTS.length; index += 1) {
      const dept = DEPARTMENTS[index]!
      const id = randomUUID()
      departmentIds.set(dept.code, id)
      await tx.organizationUnit.create({
        data: {
          id,
          name: dept.name,
          code: dept.code,
          type: 'DEPARTMENT',
          status: 'ACTIVE',
          sortOrder: (index + 1) * 10,
          parentId: school.id,
          createdById: adminId,
        },
      })
    }

    for (let index = 0; index < MAJORS.length; index += 1) {
      const major = MAJORS[index]!
      const parentId = departmentIds.get(major.department)
      if (!parentId) throw new Error(`缺少院系：${major.department}`)

      const id = randomUUID()
      majorIds.set(major.code, id)
      await tx.organizationUnit.create({
        data: {
          id,
          name: major.name,
          code: major.code,
          type: 'MAJOR',
          status: 'ACTIVE',
          sortOrder: index + 1,
          parentId,
          createdById: adminId,
        },
      })
    }

    let sortOrder = 0

    for (const grade of GRADES) {
      for (const major of MAJORS) {
        const parentId = majorIds.get(major.code)
        if (!parentId) throw new Error(`缺少专业：${major.code}`)

        for (let slot = 0; slot < CLASSES_PER_MAJOR_PER_GRADE; slot += 1) {
          const code = classCodeFor(major.code, grade, slot)
          const id = randomUUID()
          classIds.set(code, id)
          sortOrder += 1
          await tx.organizationUnit.create({
            data: {
              id,
              name: `${major.name}${String(grade).slice(2)}级${slot + 1}班`,
              code,
              type: 'CLASS',
              status: 'ACTIVE',
              sortOrder,
              gradeYear: grade,
              parentId,
              createdById: adminId,
            },
          })
        }
      }
    }
  })

  return { schoolId: school.id, departmentIds, majorIds, classIds }
}

async function invalidateMenuCache(): Promise<void> {
  const keyPrefix = process.env['MENU_CACHE_KEY_PREFIX']?.trim() || DEFAULT_MENU_CACHE_KEY_PREFIX
  const client = createClient({
    socket: {
      host: process.env['REDIS_HOST']?.trim() || '127.0.0.1',
      port: Number(process.env['REDIS_PORT'] ?? 6379),
      connectTimeout: 3_000,
      reconnectStrategy: () => false,
    },
    username: process.env['REDIS_USERNAME']?.trim() || undefined,
    password: process.env['REDIS_PASSWORD'] || undefined,
    database: Number(process.env['REDIS_DB'] ?? 0),
    disableOfflineQueue: true,
  })
  client.on('error', () => undefined)

  try {
    await client.connect()
    await client.incr(buildMenuCacheVersionKey(keyPrefix))
    await client.quit()
  } catch {
    client.destroy()
  }
}

interface GeneratedData {
  generatedStudents: Array<{ studentNo: string; name: string; grade: number; classCode: string }>
  batchRoster: Array<{ studentNo: string; name: string; classCode: string; majorCode: string }>
}

async function buildBusinessData(
  adminId: string,
  orgIds: OrgIds,
  passwordHash: string,
): Promise<GeneratedData> {
  const roles = await prisma.role.findMany({ select: { id: true, code: true } })
  const roleIdByCode = new Map(roles.map((role) => [role.code, role.id]))
  const needRole = (code: string): string => {
    const id = roleIdByCode.get(code)
    if (!id) throw new Error(`缺少角色模板：${code}`)
    return id
  }

  const classCodesByGrade = new Map<number, string[]>(
    GRADES.map((grade) => [
      grade,
      MAJORS.flatMap((major) =>
        Array.from({ length: CLASSES_PER_MAJOR_PER_GRADE }, (_, slot) =>
          classCodeFor(major.code, grade, slot),
        ),
      ),
    ]),
  )

  await prisma.$transaction(
    async (tx) => {
      const userRoles: Array<{
        id: string
        userId: string
        roleId: string
        scopeOrgUnitId: string | null
        scopeKey: string
        assignedById: string
        createdById: string
      }> = []

      const users: Array<{
        id: string
        email: string
        realName: string
        passwordHash: string
        emailVerifiedAt: Date
        status: 'ACTIVE'
        createdById: string
        phone?: string
      }> = []
      const studentProfiles: Array<{
        id: string
        userId: string
        studentNo: string
        name: string
        email: string
        classId: string
        enrollmentYear: number
        createdById: string
        updatedById: string
      }> = []

      let studentIndex = 0

      for (const grade of GRADES) {
        for (let index = 1; index <= STUDENTS_PER_GRADE; index += 1) {
          const studentNo = `${grade}${String(index).padStart(5, '0')}`
          const name = pickName(studentIndex)
          const gradeClasses = classCodesByGrade.get(grade)!
          const classCode = gradeClasses[index % gradeClasses.length]!
          const userId = randomUUID()

          users.push({
            id: userId,
            email: `s${studentNo}@demo.local`,
            realName: name,
            passwordHash,
            emailVerifiedAt: new Date(),
            status: 'ACTIVE',
            createdById: adminId,
          })
          studentProfiles.push({
            id: randomUUID(),
            userId,
            studentNo,
            name,
            email: `s${studentNo}@demo.local`,
            classId: orgIds.classIds.get(classCode)!,
            enrollmentYear: grade,
            createdById: adminId,
            updatedById: adminId,
          })
          userRoles.push({
            id: randomUUID(),
            userId,
            roleId: needRole('STUDENT'),
            scopeOrgUnitId: null,
            scopeKey: 'GLOBAL',
            assignedById: adminId,
            createdById: adminId,
          })
          studentIndex += 1
        }
      }

      // 指定账号：谢荣繁
      const specialUserId = randomUUID()
      const specialClassCode = classCodeFor('ACCT-ACCT', 2023, 0)
      users.push({
        id: specialUserId,
        email: '3243635662@qq.com',
        phone: '15697822760',
        realName: '谢荣繁',
        passwordHash,
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        createdById: adminId,
      })
      studentProfiles.push({
        id: randomUUID(),
        userId: specialUserId,
        studentNo: '202311703',
        name: '谢荣繁',
        email: '3243635662@qq.com',
        classId: orgIds.classIds.get(specialClassCode)!,
        enrollmentYear: 2023,
        createdById: adminId,
        updatedById: adminId,
      })
      userRoles.push({
        id: randomUUID(),
        userId: specialUserId,
        roleId: needRole('STUDENT'),
        scopeOrgUnitId: null,
        scopeKey: 'GLOBAL',
        assignedById: adminId,
        createdById: adminId,
      })

      await tx.user.createMany({ data: users })
      await tx.studentProfile.createMany({ data: studentProfiles })
      await tx.userRole.createMany({ data: userRoles })

      // 教职工：院系管理员、专业管理员、教师、辅导员
      const staffUsers: Array<{
        id: string
        email: string
        realName: string
        passwordHash: string
        emailVerifiedAt: Date
        status: 'ACTIVE'
        createdById: string
      }> = []
      const personnelProfiles: Array<{
        id: string
        userId: string
        employeeNo: string
        primaryOrganizationUnitId: string
        positionName: string
        status: 'ACTIVE'
        createdById: string
      }> = []
      const teacherProfiles: Array<{
        id: string
        personnelProfileId: string
        teacherNo: string
        title: string
        status: 'ACTIVE'
        createdById: string
      }> = []
      const staffRoles: typeof userRoles = []

      let staffIndex = 0
      const addStaff = (
        name: string,
        organizationUnitId: string,
        roleCode: string,
        kind: '教师' | '辅导员' | '工作人员',
      ) => {
        staffIndex += 1
        const employeeNo = `EMP${String(staffIndex).padStart(4, '0')}`
        const userId = randomUUID()
        const personnelId = randomUUID()

        staffUsers.push({
          id: userId,
          email: `staff${employeeNo.toLowerCase()}@demo.local`,
          realName: name,
          passwordHash,
          emailVerifiedAt: new Date(),
          status: 'ACTIVE',
          createdById: adminId,
        })
        personnelProfiles.push({
          id: personnelId,
          userId,
          employeeNo,
          primaryOrganizationUnitId: organizationUnitId,
          positionName: kind,
          status: 'ACTIVE',
          createdById: adminId,
        })
        staffRoles.push({
          id: randomUUID(),
          userId,
          roleId: needRole(roleCode),
          scopeOrgUnitId: organizationUnitId,
          scopeKey: organizationUnitId,
          assignedById: adminId,
          createdById: adminId,
        })

        if (kind === '教师') {
          teacherProfiles.push({
            id: randomUUID(),
            personnelProfileId: personnelId,
            teacherNo: `T${String(staffIndex).padStart(4, '0')}`,
            title: staffIndex % 3 === 0 ? '副教授' : '讲师',
            status: 'ACTIVE',
            createdById: adminId,
          })
        }
      }

      for (let index = 0; index < DEPARTMENTS.length; index += 1) {
        const dept = DEPARTMENTS[index]!
        addStaff(
          `${dept.name}管理员`,
          orgIds.departmentIds.get(dept.code)!,
          'DEPARTMENT_ADMIN',
          '工作人员',
        )
      }
      for (let index = 0; index < MAJORS.length; index += 1) {
        const major = MAJORS[index]!
        addStaff(
          `${major.name}专业管理员`,
          orgIds.majorIds.get(major.code)!,
          'MAJOR_ADMIN',
          '工作人员',
        )
      }
      for (let index = 0; index < MAJORS.length; index += 1) {
        const major = MAJORS[index]!
        addStaff(`${major.name}教师`, orgIds.majorIds.get(major.code)!, 'TEACHER', '教师')
      }
      for (let index = 0; index < MAJORS.length; index += 1) {
        const major = MAJORS[index]!
        const firstClass = classCodeFor(major.code, 2023, 0)
        addStaff(
          `${major.name}辅导员`,
          orgIds.classIds.get(firstClass)!,
          'CLASS_COORDINATOR',
          '辅导员',
        )
      }

      await tx.user.createMany({ data: staffUsers })
      await tx.personnelProfile.createMany({ data: personnelProfiles })
      await tx.teacherProfile.createMany({ data: teacherProfiles })
      await tx.userRole.createMany({ data: staffRoles })

      // 毕业批次：2027 届，先放入 2023 级前 200 名学生，留出可导入的名单
      const batchId = randomUUID()
      await tx.graduationBatch.create({
        data: {
          id: batchId,
          code: 'GRAD-2027',
          name: '2027届毕业设计（本科）',
          academicYear: 2027,
          status: 'ACTIVE',
          createdById: adminId,
        },
      })

      const eligible = studentProfiles
        .filter((profile) => profile.enrollmentYear === 2023 && profile.studentNo !== '202311703')
        .slice(0, 200)

      await tx.batchStudent.createMany({
        data: eligible.map((profile) => ({
          id: randomUUID(),
          batchId,
          studentProfileId: profile.id,
          status: 'ACTIVE',
          createdById: adminId,
        })),
      })
    },
    { maxWait: 10_000, timeout: 180_000 },
  )

  const generatedStudents = Array.from({ length: 6 }, (_, index) => {
    const grade = 2023
    const seq = 900 + index + 1
    const classCode = classCodeFor('ACCT-ACCT', grade, index % CLASSES_PER_MAJOR_PER_GRADE)

    return {
      studentNo: `${grade}${String(seq).padStart(5, '0')}`,
      name: REALISTIC_NAMES[index] ?? pickName(index),
      grade,
      classCode,
    }
  })

  const batchRoster = await prisma.studentProfile.findMany({
    where: {
      enrollmentYear: 2023,
      studentNo: { not: '202311703' },
      class: { code: { startsWith: 'ACCT-' } },
      batchStudents: { none: { batch: { code: 'GRAD-2027' } } },
    },
    select: {
      studentNo: true,
      name: true,
      class: { select: { code: true } },
    },
    take: 8,
  })

  return {
    generatedStudents,
    batchRoster: batchRoster.map((row) => ({
      studentNo: row.studentNo,
      name: row.name,
      classCode: row.class?.code ?? '',
      majorCode: row.class?.code.split('-').slice(0, 2).join('-') ?? '',
    })),
  }
}

async function writeImportFiles(data: GeneratedData): Promise<string[]> {
  const dir = path.resolve(process.cwd(), '..', 'test-data', 'imports')
  mkdirSync(dir, { recursive: true })

  const existingStudents = await prisma.studentProfile.findMany({
    where: { studentNo: { in: ['202300001', '202300002'] } },
    select: { studentNo: true, name: true },
  })
  const existingStudentNames = new Map(existingStudents.map((row) => [row.studentNo, row.name]))
  const existingStaff = await prisma.personnelProfile.findMany({
    where: { employeeNo: { in: ['EMP0001'] } },
    select: { employeeNo: true, user: { select: { realName: true } } },
  })
  const existingStaffNames = new Map(
    existingStaff.map((row) => [row.employeeNo, row.user.realName]),
  )

  const files: Array<{ name: string; content: string }> = [
    {
      name: '01-organizations.csv',
      content: csv(
        ['组织编码', '组织名称', '组织类型', '上级编码', '入学年份', '排序'],
        [
          [SCHOOL_CODE, SCHOOL_NAME, '学校', '', '', 0],
          ['ACCT', '会计学院', '院系', SCHOOL_CODE, '', 10],
          ['ARTS', '艺术学院', '院系', SCHOOL_CODE, '', 70],
          ['ARTS-AD', '广告学', '专业', 'ARTS', '', 1],
          ['ARTS-AD-2301', '广告学23级1班', '班级', 'ARTS-AD', 2023, 1],
          ['ARTS-AD-2401', '广告学24级1班', '班级', 'ARTS-AD', 2024, 2],
          ['ACCT', '会计学院（重复编码测试）', '院系', SCHOOL_CODE, '', 99],
          ['BAD-CLASS', '广告学24级1班（上级不存在测试）', '班级', 'NOT_EXIST', 2023, 99],
        ],
      ),
    },
    {
      name: '02-students.csv',
      content: csv(
        ['学号', '姓名', '邮箱', '班级编码', '学院编码', '入学年份', '激活码'],
        [
          ...data.generatedStudents
            .slice(0, 3)
            .map((student) => [
              student.studentNo,
              student.name,
              `new${student.studentNo}@demo.local`,
              'ACCT-ACCT',
              'ACCT',
              student.grade,
              '',
            ]),
          [
            '202300001',
            `${existingStudentNames.get('202300001') ?? '王子涵'}（学号已存在测试）`,
            's202300001@demo.local',
            'ACCT-ACCT',
            'ACCT',
            2023,
            '',
          ],
          [
            '202300002',
            `${existingStudentNames.get('202300002') ?? '李宇轩'}（学号已存在测试）`,
            's202300002@demo.local',
            'ACCT-ACCT',
            'ACCT',
            2023,
            '',
          ],
          [
            data.generatedStudents[0]!.studentNo,
            '陈嘉怡（文件内重复测试）',
            `dup${data.generatedStudents[0]!.studentNo}@demo.local`,
            'ACCT-ACCT',
            'ACCT',
            2023,
            '',
          ],
          [
            '202319999',
            '刘一鸣（邮箱格式错误测试）',
            'not-an-email',
            'ACCT-ACCT',
            'ACCT',
            2023,
            '',
          ],
        ],
      ),
    },
    {
      name: '03-staff.csv',
      content: csv(
        ['工号', '姓名', '组织编码', '人员类型', '岗位', '教师工号', '职称'],
        [
          ['EMP9001', '张思远', 'ACCT', '教师', '专任教师', 'T9001', '讲师'],
          ['EMP9002', '李欣妍', 'FIN', '辅导员', '辅导员', '', ''],
          ['EMP9003', '赵静怡', SCHOOL_CODE, '工作人员', '行政', '', ''],
          [
            'EMP0001',
            `${existingStaffNames.get('EMP0001') ?? '王浩然'}（工号已存在测试）`,
            'ACCT',
            '工作人员',
            '管理员',
            '',
            '',
          ],
          ['EMP9001', '黄文博（工号重复测试）', 'ACCT', '教师', '专任教师', 'T9002', '讲师'],
          [
            'EMP9004',
            '周雨萱（组织编码不存在测试）',
            'NOT_EXIST',
            '教师',
            '专任教师',
            'T9004',
            '讲师',
          ],
        ],
      ),
    },
    {
      name: '04-batch-roster.csv',
      content: csv(
        ['学号', '姓名', '学院编码', '专业编码', '班级编码'],
        [
          ['202311703', '谢荣繁', 'ACCT', 'ACCT-ACCT', 'ACCT-ACCT-2301'],
          ...data.batchRoster
            .slice(0, 2)
            .map((student) => [
              student.studentNo,
              student.name,
              'ACCT',
              student.majorCode,
              student.classCode,
            ]),
          [
            data.batchRoster[0]?.studentNo ?? '202300201',
            '王浩然（文件内重复测试）',
            'ACCT',
            data.batchRoster[0]?.majorCode ?? 'ACCT-ACCT',
            data.batchRoster[0]?.classCode ?? 'ACCT-ACCT-2301',
          ],
          ['202399999', '李欣妍（未知学号测试）', 'ACCT', 'ACCT-ACCT', 'ACCT-ACCT-2301'],
          [
            data.batchRoster[2]?.studentNo ?? '202300202',
            '周雨萱（姓名不匹配测试）',
            'ACCT',
            data.batchRoster[2]?.majorCode ?? 'ACCT-CMA',
            'ACCT-CMA-2301',
          ],
        ],
      ),
    },
  ]

  const paths: string[] = []

  for (const file of files) {
    const filePath = path.join(dir, file.name)
    writeFileSync(filePath, `\uFEFF${file.content}`, 'utf8')
    paths.push(filePath)
  }

  return paths
}

/** 空库模式：生成大体量 CSV，由用户自己按顺序导入；数据库只保留超管与学校根节点 */
function writeLargeImportFiles(): string[] {
  const dir = path.resolve(process.cwd(), '..', 'test-data', 'imports')
  mkdirSync(dir, { recursive: true })

  const selfClassCode = (majorCode: string, grade: number, slot: number): string =>
    `${majorCode}-${String(grade).slice(2)}${String(slot + 1).padStart(2, '0')}-A`

  const students: Array<{
    studentNo: string
    name: string
    email: string
    grade: number
    classPrefix: string
    classFull: string
    majorCode: string
    departmentCode: string
  }> = []

  for (const [gradeIndex, grade] of GRADES.entries()) {
    for (let index = 1; index <= STUDENTS_PER_GRADE; index += 1) {
      const classSlot = (index - 1) % (MAJORS.length * CLASSES_PER_MAJOR_PER_GRADE)
      const major = MAJORS[Math.floor(classSlot / CLASSES_PER_MAJOR_PER_GRADE)]!
      const slot = classSlot % CLASSES_PER_MAJOR_PER_GRADE
      const classFull = selfClassCode(major.code, grade, slot)
      const studentNo = `${grade}${String(index).padStart(5, '0')}`

      students.push({
        studentNo,
        name: pickName(gradeIndex * STUDENTS_PER_GRADE + index),
        email: `s${studentNo}@demo.local`,
        grade,
        classPrefix: classFull.slice(0, -2),
        classFull,
        majorCode: major.code,
        departmentCode: major.department,
      })
    }
  }

  const specialStudent = {
    studentNo: '202311703',
    name: '谢荣繁',
    email: '3243635662@qq.com',
    grade: 2023,
    classPrefix: selfClassCode('ACCT-ACCT', 2023, 0).slice(0, -2),
    classFull: selfClassCode('ACCT-ACCT', 2023, 0),
    majorCode: 'ACCT-ACCT',
    departmentCode: 'ACCT',
  }

  const organizationRows: Array<Array<string | number | null>> = [
    [SCHOOL_CODE, SCHOOL_NAME, '学校', '', '', 0],
  ]
  let orgSortOrder = 0

  for (const [deptIndex, dept] of DEPARTMENTS.entries()) {
    orgSortOrder += 1
    organizationRows.push([dept.code, dept.name, '院系', SCHOOL_CODE, '', (deptIndex + 1) * 10])

    for (const [majorIndex, major] of MAJORS.entries()) {
      if (major.department !== dept.code) continue

      organizationRows.push([major.code, major.name, '专业', dept.code, '', majorIndex + 1])

      for (const grade of GRADES) {
        for (let slot = 0; slot < CLASSES_PER_MAJOR_PER_GRADE; slot += 1) {
          orgSortOrder += 1
          organizationRows.push([
            selfClassCode(major.code, grade, slot),
            `${major.name}${String(grade).slice(2)}级${slot + 1}班`,
            '班级',
            major.code,
            grade,
            orgSortOrder,
          ])
        }
      }
    }
  }

  organizationRows.push(['ACCT', '会计学院（重复编码测试）', '院系', SCHOOL_CODE, '', 999])
  organizationRows.push([
    'BAD-CLASS',
    '会计学23级1班（上级不存在测试）',
    '班级',
    'NOT_EXIST',
    2023,
    999,
  ])

  const staffRows: Array<Array<string | number | null>> = []
  let staffIndex = 0
  const staffEmail = (employeeNo: string) => {
    if (employeeNo === 'EMP0001') return 'h3212278838@gmail.com'
    const suffix = [...employeeNo]
      .reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) % 0xffff, 7)
      .toString(16)
      .padStart(4, '0')

    return `${employeeNo.toLowerCase()}-${suffix}@demo.local`
  }
  const addStaff = (
    organizationCode: string,
    kind: '教师' | '辅导员' | '工作人员',
    positionName: string,
    title = '',
  ) => {
    staffIndex += 1
    const employeeNo = `EMP${String(staffIndex).padStart(4, '0')}`

    staffRows.push([
      employeeNo,
      pickName(500 + staffIndex),
      staffEmail(employeeNo),
      organizationCode,
      kind,
      positionName,
      kind === '教师' ? `T${String(staffIndex).padStart(4, '0')}` : '',
      title,
      '在职',
    ])
  }

  for (const dept of DEPARTMENTS) addStaff(dept.code, '工作人员', '院系管理员')
  for (const major of MAJORS) addStaff(major.code, '工作人员', '专业管理员')
  for (const [index, major] of MAJORS.entries()) {
    addStaff(major.code, '教师', '专任教师', index % 3 === 0 ? '副教授' : '讲师')
  }
  for (const major of MAJORS) addStaff(major.code, '辅导员', '辅导员')

  staffRows.push([
    'EMP9001',
    '黄文博（工号重复测试）',
    staffEmail('EMP9001'),
    'ACCT',
    '教师',
    '专任教师',
    'T9001',
    '讲师',
    '在职',
  ])
  staffRows.push([
    'EMP9004',
    '周雨萱（组织编码不存在测试）',
    staffEmail('EMP9004'),
    'NOT_EXIST',
    '教师',
    '专任教师',
    'T9004',
    '讲师',
    '在职',
  ])

  const batchRosterRows: Array<Array<string | number | null>> = [...students, specialStudent]
    .filter((student) => student.grade === 2023)
    .map((student) => [
      student.studentNo,
      student.name,
      student.departmentCode,
      student.majorCode,
      student.classFull,
    ])

  const firstBatchStudent = batchRosterRows[0]!
  batchRosterRows.push([
    firstBatchStudent[0],
    '王浩然（文件内重复测试）',
    firstBatchStudent[2],
    firstBatchStudent[3],
    firstBatchStudent[4],
  ])
  batchRosterRows.push([
    '202399999',
    '李欣妍（未知学号测试）',
    'ACCT',
    'ACCT-ACCT',
    selfClassCode('ACCT-ACCT', 2023, 0),
  ])
  batchRosterRows.push([
    batchRosterRows[1]![0],
    '周雨萱（姓名不匹配测试）',
    batchRosterRows[1]![2],
    batchRosterRows[1]![3],
    batchRosterRows[1]![4],
  ])

  const files: Array<{ name: string; content: string }> = [
    {
      name: '01-organizations.csv',
      content: csv(
        ['组织编码', '组织名称', '组织类型', '上级编码', '入学年份', '排序'],
        organizationRows,
      ),
    },
    {
      name: '02-students.csv',
      content: csv(
        ['学号', '姓名', '邮箱', '班级编码', '学院编码', '入学年份', '激活码'],
        [
          ...students.map((student) => [
            student.studentNo,
            student.name,
            student.email,
            student.classPrefix,
            student.departmentCode,
            student.grade,
            '',
          ]),
          [
            specialStudent.studentNo,
            specialStudent.name,
            specialStudent.email,
            specialStudent.classPrefix,
            specialStudent.departmentCode,
            specialStudent.grade,
            '',
          ],
          [
            students[0]!.studentNo,
            '陈嘉怡（文件内重复测试）',
            `dup${students[0]!.studentNo}@demo.local`,
            students[0]!.classPrefix,
            students[0]!.departmentCode,
            2023,
            '',
          ],
          [
            '202319999',
            '刘一鸣（邮箱格式错误测试）',
            'not-an-email',
            'ACCT-ACCT-2301',
            'ACCT',
            2023,
            '',
          ],
        ],
      ),
    },
    {
      name: '03-staff.csv',
      content: csv(
        ['工号', '姓名', '邮箱', '组织编码', '人员类型', '岗位', '教师工号', '职称', '任职状态'],
        staffRows,
      ),
    },
    {
      name: '04-batch-roster.csv',
      content: csv(['学号', '姓名', '学院编码', '专业编码', '班级编码'], batchRosterRows),
    },
  ]

  return files.map((file) => {
    const filePath = path.join(dir, file.name)

    writeFileSync(filePath, `\uFEFF${file.content}`, 'utf8')

    return filePath
  })
}

async function main(): Promise<void> {
  const adminId = await resetBusinessData()
  runBaseSeed()

  if (MINIMAL_MODE) {
    await invalidateMenuCache()
    const paths = writeLargeImportFiles()

    console.log('空库初始化完成：')
    console.log(`- 学校：${SCHOOL_NAME}（仅保留根节点）`)
    console.log('- 业务数据：已清空，由用户自行导入')
    console.log('- 导入文件：')
    for (const filePath of paths) console.log(`  ${filePath}`)

    await prisma.$disconnect()

    return
  }

  const orgIds = await buildOrganizationTree(adminId)
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id })
  const data = await buildBusinessData(adminId, orgIds, passwordHash)
  await invalidateMenuCache()
  const paths = await writeImportFiles(data)

  const studentCount = await prisma.studentProfile.count()
  const classCount = await prisma.organizationUnit.count({ where: { type: 'CLASS' } })
  const batchCount = await prisma.batchStudent.count()

  console.log('测试数据集初始化完成：')
  console.log(`- 学校：${SCHOOL_NAME}`)
  console.log(`- 班级：${classCount}`)
  console.log(`- 学生档案：${studentCount}`)
  console.log(`- 2027 届批次学生：${batchCount}`)
  console.log(`- 测试密码：${PASSWORD}`)
  console.log('- 指定账号：3243635662@qq.com / 202311703 / 谢荣繁')
  console.log('- 导入文件：')
  for (const filePath of paths) console.log(`  ${filePath}`)

  await prisma.$disconnect()
}

main().catch(async (error) => {
  console.error(error)
  await prisma.$disconnect()
  process.exitCode = 1
})
