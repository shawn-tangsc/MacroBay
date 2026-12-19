/**
 * 把误落成短号的 `publish_post.id` 迁回完整 requestKey（2026-12-12 真机：
 * 巳蛇传不带 `#` 的短号，旧正则是 `^#XXXX$` 没认出来，把短号当单号落库）。
 *
 * 约束（Chief 2026-12-12 定的六条）：
 *  1. 改前备份一次库（文件名带日期与原因）；
 *  2. 单事务：publish_post.id／publish_post_version.post_id／publish_delivery_attempt.post_id 三张一起改；
 *  3. 只动短号 id 那几行，按精确匹配，不扫别的；
 *  4. 幂等：完整号那行已存在就跳过并记日志，不覆盖；
 *  5. 改完对账：三张表各改几行、孤儿行（子表 post_id 指向不存在的 post）几条；
 *  6. 放进 `capabilities/we-media/tools/` 可重跑，不进产品运行时。
 *
 * 用法：pnpm exec tsx capabilities/we-media/tools/migrate-publish-short-ids.mts --data-dir <目录> [--dry]
 * 数据目录取显式 `--data-dir <目录>`（或 `--data-dir=<目录>`），否则取环境变量 `MACROBAY_DATA_DIR`；
 * 二者都没给就报用法并退出——**不再默认拼任何产品数据路径**，脚本里不出现产品 id。
 *
 * 开库走统一入口（`@platform/storage/sqlite/openSqliteDatabase`）：`busy_timeout` 与 WAL 只有一份实现，
 * 脚本写出来的库也是真库，`sqliteOpenPathBoundary` 守卫据此拦裸开。
 */
import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

import { shortOrderId } from '@platform/ai/agent/capabilities/group/shortOrderId'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '@platform/storage/sqlite/tempDirectoryReadiness'

const argv = process.argv.slice(2)
const dryRun = argv.includes('--dry')
const usage = '用法：pnpm exec tsx capabilities/we-media/tools/migrate-publish-short-ids.mts --data-dir <目录> [--dry]'
const dataDirArg = (() => {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    if (arg === '--data-dir') return argv[index + 1] ?? ''
    if (arg.startsWith('--data-dir=')) return arg.slice('--data-dir='.length)
  }
  return undefined
})()
const dataDir = dataDirArg !== undefined && dataDirArg.trim() !== '' ? dataDirArg.trim() : process.env.MACROBAY_DATA_DIR?.trim()
if (dataDir === undefined || dataDir === '') {
  console.error('缺少数据目录：请传 --data-dir <目录>，或设置环境变量 MACROBAY_DATA_DIR。')
  console.error(usage)
  process.exit(1)
}
const boardPath = join(dataDir, 'publish-board.sqlite')
const workPath = join(dataDir, 'market-analysis.sqlite')

if (!existsSync(boardPath)) {
  console.error(`找不到帖子库：${boardPath}`)
  process.exit(1)
}

// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()

const stamp = new Date().toISOString().slice(0, 10).replace(/-/gu, '')
const backupPath = `${boardPath}.bak-short-id-${stamp}-${Date.now()}`
if (!dryRun) {
  copyFileSync(boardPath, backupPath)
  console.log(`备份：${backupPath}`)
}

// 1) 用工作日志里的完整单号建 短号 → 完整号 的映射（只取 askbot: 前缀的行）
const aliases = new Map<string, string>()
if (existsSync(workPath)) {
  const work = openSqliteDatabase(workPath, { readOnly: true })
  const rows = work.prepare("select distinct work_key from mi_work_log where work_key like 'askbot:%'").all() as unknown as { work_key: string }[]
  for (const row of rows) {
    const requestKey = String(row.work_key).slice('askbot:'.length)
    aliases.set(shortOrderId(requestKey), requestKey)
  }
  work.close()
}

// 2) 找短号 id 的行
const board = openSqliteDatabase(boardPath)
// 子表对父表有 FK：先改父 id 必然撞约束。整个迁移在一个事务里做，事务前关 FK、事务后立即做孤儿对账。
board.exec('pragma foreign_keys = off')
const posts = board.prepare('select id from publish_post').all() as unknown as { id: unknown }[]
const targets: { short: string; full: string }[] = []
for (const row of posts) {
  const id = String(row.id)
  if (!/^[0-9A-Z]{4}$/u.test(id)) continue
  const full = aliases.get(`#${id}`)
  if (full === undefined) {
    console.log(`跳过 ${id}：工作日志里找不到对应的完整单号`)
    continue
  }
  targets.push({ short: id, full })
}

const report = { posts: 0, versions: 0, attempts: 0, skipped: 0 }
board.exec(dryRun ? 'begin' : 'begin immediate')
try {
  for (const { short, full } of targets) {
    const existing = board.prepare('select 1 from publish_post where id = ?').get(full)
    if (existing !== undefined) {
      report.skipped += 1
      console.log(`跳过 ${short} → ${full}：完整号那行已存在（不覆盖）`)
      continue
    }
    board.prepare('update publish_post set id = ? where id = ?').run(full, short)
    report.posts += 1
    const versions = board.prepare('update publish_post_version set post_id = ? where post_id = ?').run(full, short)
    report.versions += Number(versions.changes ?? 0)
    const attempts = board.prepare('update publish_delivery_attempt set post_id = ? where post_id = ?').run(full, short)
    report.attempts += Number(attempts.changes ?? 0)
    console.log(`迁 ${short} → ${full}`)
  }
  board.exec(dryRun ? 'rollback' : 'commit')
} catch (error) {
  board.exec('rollback')
  console.error('迁移失败，已回滚：', error)
  board.close()
  process.exit(1)
}

// 3) 对账：孤儿行
const orphans = board.prepare(`
  select count(*) as n from publish_post_version v
  where not exists (select 1 from publish_post p where p.id = v.post_id)
`).get() as { n?: number } | undefined
const orphanAttempts = board.prepare(`
  select count(*) as n from publish_delivery_attempt a
  where not exists (select 1 from publish_post p where p.id = a.post_id)
`).get() as { n?: number } | undefined
board.exec('pragma foreign_keys = on')
board.close()

console.log(dryRun ? '（dry run，已回滚）' : '完成')
console.log(`publish_post 改 ${report.posts} 行／publish_post_version 改 ${report.versions} 行／publish_delivery_attempt 改 ${report.attempts} 行／跳过 ${report.skipped} 行`)
console.log(`孤儿行：version ${Number(orphans?.n ?? 0)} 条，attempt ${Number(orphanAttempts?.n ?? 0)} 条`)
