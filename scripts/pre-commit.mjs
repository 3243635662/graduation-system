#!/usr/bin/env node
/**
 * 提交前格式化钩子（nano-staged 替代品）。
 *
 * 与原来的 nano-staged 配置等价：只对暂存文件执行 oxlint --fix + oxfmt。
 * 区别：按批调用工具并直接传 Node CLI 入口，避免 Windows 上
 * "The command line is too long"（约 100+ 个文件一次性拼命令行会超限）。
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 每批最多 40 个文件，同时限制累计路径长度，留出足够命令行余量 */
const CHUNK_SIZE = 40
const MAX_ARG_CHARS = 4000

const CODE_FILE = /\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts|vue)$/i
const TEXT_FILE = /\.(?:json|jsonc|css|scss|less|html|md|mdx|yml|yaml)$/i

/** 与原 nano-staged 配置一致：只处理新增/复制/修改/重命名，跳过删除 */
function stagedFiles() {
  const result = spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  })

  if (result.error) throw result.error
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '读取暂存文件失败\n')
    process.exit(result.status ?? 1)
  }

  return result.stdout.split('\0').filter(Boolean)
}

/** 未暂存的工作区改动：只有真正被工具修改的文件才需要重新暂存 */
function unstagedFiles() {
  const result = spawnSync('git', ['diff', '--name-only', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  })

  if (result.error || result.status !== 0) return []

  return result.stdout.split('\0').filter(Boolean)
}

function chunks(files) {
  const batches = []
  let current = []
  let length = 0

  for (const file of files) {
    const cost = file.length + 1

    if (current.length >= CHUNK_SIZE || length + cost > MAX_ARG_CHARS) {
      batches.push(current)
      current = []
      length = 0
    }

    current.push(file)
    length += cost
  }

  if (current.length > 0) batches.push(current)

  return batches
}

function toolEntry(name) {
  const entry = path.join(ROOT, 'node_modules', name, 'bin', name)

  if (!existsSync(entry)) {
    throw new Error(`找不到 ${name} CLI：${entry}，请先执行 pnpm install`)
  }

  return entry
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  })

  if (result.error) throw result.error

  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? '')
    process.stderr.write(result.stderr ?? '')
    process.exit(result.status ?? 1)
  }
}

function main() {
  const staged = stagedFiles()
  const codeFiles = staged.filter((file) => CODE_FILE.test(file))
  const textFiles = staged.filter((file) => TEXT_FILE.test(file))

  for (const batch of chunks(codeFiles)) {
    // 直接调用 Node CLI，避免 shell 参与路径转义与长度限制
    run(process.execPath, [
      toolEntry('oxlint'),
      '--fix',
      '--no-error-on-unmatched-pattern',
      ...batch,
    ])
  }

  for (const batch of chunks(codeFiles)) {
    run(process.execPath, [toolEntry('oxfmt'), '--no-error-on-unmatched-pattern', ...batch])
  }

  for (const batch of chunks(textFiles)) {
    run(process.execPath, [toolEntry('oxfmt'), '--no-error-on-unmatched-pattern', ...batch])
  }

  // 把被格式化器改动的文件重新暂存，保证修复进入本次提交
  const touched = new Set([...codeFiles, ...textFiles])
  const modified = unstagedFiles().filter((file) => touched.has(file))

  if (modified.length > 0) {
    for (const batch of chunks(modified)) {
      run('git', ['add', '--', ...batch])
    }

    console.log(`[pre-commit] 已重新暂存 ${modified.length} 个被修复的文件`)
  }
}

try {
  main()
} catch (error) {
  console.error('[pre-commit] 执行失败：', error instanceof Error ? error.message : String(error))
  process.exit(1)
}
