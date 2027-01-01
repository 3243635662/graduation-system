import 'dotenv/config'
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import * as argon2 from 'argon2'

import { PrismaClient } from '../generated/prisma/client.js'

/**
 * 开发/演示用：把未激活的学生花名册档案批量代激活。
 *
 * 与正式激活（POST /api/auth/register）做的事完全一致：
 *   1. 创建 User（ACTIVE、邮箱视为已验证、统一演示密码）
 *   2. 绑定 STUDENT 角色（scopeKey=GLOBAL）
 *   3. 档案绑定 userId、清空一次性激活码、记录 boundAt
 * 唯一区别是跳过邮箱验证码与一次性激活码校验，账号功能不受影响。
 *
 * 用法（在 backend 目录下）：
 *   npx tsx prisma/activate-students.ts                       # 激活全部未绑定档案
 *   npx tsx prisma/activate-students.ts --class ACCT-ACCT-2301-A   # 只激活指定班级（code 或 id）
 *   npx tsx prisma/activate-students.ts --limit 30            # 只激活前 30 个
 *   npx tsx prisma/activate-students.ts --password Demo@2026  # 指定统一密码
 */

const args = process.argv.slice(2)
function readArg(name: string): string | undefined {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

const classFilter = readArg('--class')
const limit = readArg('--limit') ? Number(readArg('--limit')) : undefined
const password = readArg('--password') ?? 'Demo@2026'

const databaseUrl = process.env['DATABASE_URL']
if (!databaseUrl) throw new Error('缺少 DATABASE_URL 环境变量')

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) })

async function main(): Promise<void> {
  const studentRole = await prisma.role.findUnique({
    where: { code: 'STUDENT' },
    select: { id: true },
  })
  if (!studentRole) throw new Error('STUDENT 角色不存在，请先执行数据库 Seed')

  const passwordHash = await argon2.hash(password)

  const where = {
    userId: null,
    ...(classFilter ? { class: { OR: [{ code: classFilter }, { id: classFilter }] } } : {}),
  }

  const profiles = await prisma.studentProfile.findMany({
    where,
    select: { id: true, studentNo: true, name: true, email: true },
    orderBy: { studentNo: 'asc' },
    take: limit,
  })

  if (profiles.length === 0) {
    console.log('没有符合条件的未激活学生档案，无需处理。')
    return
  }

  console.log(`待激活学生: ${profiles.length} 个（统一密码: ${password}）`)

  let activated = 0
  let skipped = 0

  for (const profile of profiles) {
    const email = profile.email?.trim().toLowerCase() || `s${profile.studentNo}@demo.local`
    try {
      await prisma.$transaction(async (tx) => {
        // 档案上登记的邮箱可能已被其他账号占用（例如人工测试时注册过）
        const emailTaken = await tx.user.findUnique({
          where: { email },
          select: { id: true },
        })
        const finalEmail = emailTaken
          ? `${email.split('@')[0]}-${profile.studentNo}@${email.split('@')[1]}`
          : email

        const user = await tx.user.create({
          data: {
            email: finalEmail,
            passwordHash,
            realName: profile.name,
            emailVerifiedAt: new Date(),
            status: 'ACTIVE',
          },
          select: { id: true },
        })

        await tx.userRole.create({
          data: { userId: user.id, roleId: studentRole.id, scopeKey: 'GLOBAL' },
        })

        // 条件更新兜底并发：档案被别人先绑定时会失败
        const bound = await tx.studentProfile.updateMany({
          where: { id: profile.id, userId: null },
          data: { userId: user.id, bindingCodeHash: null, boundAt: new Date() },
        })
        if (bound.count !== 1) throw new Error('档案已被绑定')
      })
      activated += 1
    } catch (error) {
      skipped += 1
      console.warn(
        `跳过 ${profile.studentNo} ${profile.name}:`,
        error instanceof Error ? error.message : error,
      )
    }
  }

  console.log(`完成：激活 ${activated} 个，跳过 ${skipped} 个。`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
