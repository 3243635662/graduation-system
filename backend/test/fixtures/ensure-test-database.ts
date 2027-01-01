import 'dotenv/config'

/**
 * e2e 防护：禁止在开发库上运行。
 *
 * e2e 测试会向数据库写入大量测试数据（用户、组织、批次、课题等），
 * 必须指向独立测试库，例如：
 *   DATABASE_URL="mysql://.../graduation_system_e2e?..." npx vitest run --config ./vitest.config.e2e.ts
 */
export function ensureTestDatabase(): void {
  const databaseUrl = process.env['DATABASE_URL']

  if (!databaseUrl) {
    throw new Error('e2e 测试缺少 DATABASE_URL 环境变量')
  }

  let dbName: string
  try {
    dbName = new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0]!
  } catch {
    throw new Error(`e2e 测试的 DATABASE_URL 无法解析: ${databaseUrl}`)
  }

  if (dbName === 'graduation_system') {
    throw new Error(
      `拒绝在开发库 (${dbName}) 上运行 e2e 测试：测试会写入大量脏数据。` +
        '请将 DATABASE_URL 指向独立测试库，例如 graduation_system_e2e。',
    )
  }
}

ensureTestDatabase()
