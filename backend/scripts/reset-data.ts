import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'

import { DEFAULT_MENU_CACHE_KEY_PREFIX, buildMenuCacheVersionKey } from '@graduation/shared'
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { createClient } from 'redis'

import { PrismaClient } from '../generated/prisma/client.js'

/**
 * 清空业务数据并保留学校超级管理员，同时删除本地上传文件。
 *
 * 用法：
 *   pnpm --filter backend reset:data
 *   或 cd backend && RESET_DATA_CONFIRM=true npx tsx scripts/reset-data.ts
 *   或 cd backend && npx tsx scripts/reset-data.ts --confirm
 *
 * 只处理本地：不会删除七牛等云端对象，云端需要手动清空对应 Bucket。
 */
const confirmed = process.argv.includes('--confirm') || process.env['RESET_DATA_CONFIRM'] === 'true'

if (!confirmed) {
  throw new Error(
    '拒绝执行：该脚本会清空数据库业务数据和本地上传文件。请追加 --confirm 参数或设置 RESET_DATA_CONFIRM=true。',
  )
}

const databaseUrl = process.env['DATABASE_URL']
const superAdminEmail = process.env['SUPER_ADMIN_EMAIL']?.trim()

if (!databaseUrl || !superAdminEmail) {
  throw new Error('缺少 DATABASE_URL 或 SUPER_ADMIN_EMAIL 环境变量')
}

const DEFAULT_LOCAL_ROOT = './.data/private-files'
const DEFAULT_TEMP_ROOT = './.data/upload-tmp'

const localRoot = path.resolve(process.env['STORAGE_LOCAL_ROOT']?.trim() || DEFAULT_LOCAL_ROOT)
const tempRoot = path.resolve(process.env['STORAGE_TEMP_ROOT']?.trim() || DEFAULT_TEMP_ROOT)

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) })

interface SchoolRoot {
  name: string
  code: string
}

async function readSchoolRoot(): Promise<SchoolRoot | null> {
  return prisma.organizationUnit.findFirst({
    where: { type: 'SCHOOL' },
    select: { name: true, code: true },
  })
}

async function resetDatabase(
  targetAdminEmail: string,
): Promise<{ email: string; realName: string }> {
  const superAdmin = await prisma.user.findUnique({
    where: { email: targetAdminEmail },
    select: { id: true, email: true, realName: true },
  })

  if (!superAdmin) {
    throw new Error(`未找到需要保留的超级管理员账号：${targetAdminEmail}`)
  }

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
      await tx.topicReview.deleteMany()
      await tx.topicVersion.deleteMany()
      await tx.topic.deleteMany()
      await tx.systemSetting.deleteMany()
      await tx.batchStudent.deleteMany()
      await tx.graduationBatch.deleteMany()
      await tx.fileObject.deleteMany()
      await tx.studentProfile.deleteMany()
      await tx.teacherProfile.deleteMany()
      await tx.personnelProfile.deleteMany()
      await tx.userRoleHistory.deleteMany()
      await tx.userRole.deleteMany()
      await tx.user.deleteMany({ where: { id: { not: superAdmin.id } } })
      await tx.organizationUnit.deleteMany({ where: { type: 'CLASS' } })
      await tx.organizationUnit.deleteMany({ where: { type: 'MAJOR' } })
      await tx.organizationUnit.deleteMany({ where: { type: 'DEPARTMENT' } })
      await tx.organizationUnit.deleteMany({ where: { type: 'SCHOOL' } })
    },
    { maxWait: 10_000, timeout: 120_000 },
  )

  return { email: superAdmin.email ?? targetAdminEmail, realName: superAdmin.realName }
}

function runBaseSeed(schoolRoot: SchoolRoot | null): void {
  const env: NodeJS.ProcessEnv = { ...process.env }

  if (schoolRoot) {
    env['SCHOOL_NAME'] = schoolRoot.name
    env['SCHOOL_CODE'] = schoolRoot.code
  }

  execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: process.cwd(),
    env,
    stdio: 'inherit',
  })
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

function clearLocalFiles(): string[] {
  const removed: string[] = []

  for (const directory of [localRoot, tempRoot]) {
    rmSync(directory, { recursive: true, force: true })
    removed.push(directory)
  }

  return removed
}

async function main(): Promise<void> {
  const schoolRoot = await readSchoolRoot()
  const admin = await resetDatabase(superAdminEmail!)

  console.log(`已清空数据库业务数据，保留超级管理员：${admin.email}（${admin.realName}）`)
  console.log('正在重建系统基础数据（角色、权限、菜单、学校根节点）...')
  runBaseSeed(schoolRoot)
  await invalidateMenuCache()

  const removed = clearLocalFiles()
  console.log('已删除本地上传目录：')
  for (const directory of removed) console.log(`  ${directory}`)
  console.log('云端对象（如七牛 Bucket）不会自动删除，请手动清空。')
}

main()
  .catch((error: unknown) => {
    console.error('重置失败：', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
