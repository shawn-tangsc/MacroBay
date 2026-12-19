#!/usr/bin/env tsx
/**
 * 日历值修订表**存量压缩**的维护入口（用户 2026-12-09 拍板；架构师实测：177 万行里 98.9% 是同值重复记账）。
 *
 * 用法（在仓库根目录）：
 *
 *   # 先看数，不写任何东西
 *   pnpm exec tsx capabilities/event-watch/tools/compact-calendar-revisions.mts --database <库> --directory <归档目录> --dry-run
 *
 *   # 真跑：归档 → 对账 → 删；跑完可选 vacuum 收文件体积
 *   pnpm exec tsx capabilities/event-watch/tools/compact-calendar-revisions.mts --database <库> --directory <归档目录> [--vacuum]
 *
 * 说明：
 * - **先归档、验过再删**；归档失败或对账不过 → 一条都不删（exit 2，打印原因）。
 * - 幂等：跑完再跑一遍是「0 行归档、0 行删除」。
 * - `--database` 给副本就用副本跑；给真库就是真库。脚本自身不复制、不备份——
 *   在真库上跑之前，先自己 `cp` 一份（或 `sqlite3 <库> ".backup <副本>"`）。
 * - `--directory` 必须是**日历内容寻址归档目录**（`<数据目录>/macro-calendar-evidence`（数据目录由 `--database`/`--directory` 或运行环境给定）），
 *   与保留期归档共用同一批文件；给别的目录会让「归档能读回来」断掉。
 */
import { statSync } from 'node:fs'

import { openSqliteDatabase } from '../../../platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '../../../platform/storage/sqlite/tempDirectoryReadiness'
import { compactCalendarRevisionRows, planCalendarRevisionCompaction } from '@capabilities/event-watch'

const args = process.argv.slice(2)
const valueOf = (flag: string): string | undefined => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}
const database = valueOf('--database')
const directory = valueOf('--directory')
const dryRun = args.includes('--dry-run')
const vacuum = args.includes('--vacuum')

if (!database || !directory) {
  console.error('用法：tsx capabilities/event-watch/tools/compact-calendar-revisions.mts --database <库> --directory <归档目录> [--dry-run] [--vacuum]')
  process.exit(1)
}

const bytesOf = (path: string): number => {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()
const db = openSqliteDatabase(database)
const before = bytesOf(database)
const startedAt = Date.now()
try {
  const plan = planCalendarRevisionCompaction(db)
  console.log(JSON.stringify({ stage: 'plan', ...plan }))
  const report = await compactCalendarRevisionRows(db, { directory, dryRun })
  console.log(JSON.stringify({ stage: 'done', ...report, ms: Date.now() - startedAt }))
  if (report.failed) {
    console.error(`压缩未执行：${report.failed.reason} ${report.failed.detail ?? ''}`.trim())
    process.exit(2)
  }
  if (vacuum) {
    const vacuumStartedAt = Date.now()
    db.exec('vacuum')
    console.log(JSON.stringify({ stage: 'vacuum', ms: Date.now() - vacuumStartedAt }))
  }
  const after = bytesOf(database)
  console.log(JSON.stringify({ stage: 'size', beforeBytes: before, afterBytes: after, freedBytes: before - after }))
} finally {
  db.close()
}
