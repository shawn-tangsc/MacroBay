#!/usr/bin/env tsx
/**
 * 十二生肖殿 S5：退役旧分析表（**一次性、手动跑**）。
 *
 * 执行顺序（写死，别提前）：
 * 1. 「什么情况下作废」搬进结论 payload —— 归 AI 分析线；这一步没完成，本脚本不许对真实库跑，
 *    否则读者的预测验证链会被静默删掉；
 * 2. S4 殿页面上线、读者能看；
 * 3. 才允许对真实库跑本脚本。
 *
 * 本脚本只做五件事，顺序就是安全顺序：
 *   `wal_checkpoint(truncate)` → 整库备份（打印路径与大小）→ 五张表逐张 `count(*)` →
 *   按依赖顺序 `DROP TABLE IF EXISTS`（验证 → 预测 → 账本 → 时间轴 → 摘要）→
 *   `sqlite_master` 五表 0 命中 + 其余表行数前后一致。
 *
 * 不做：不挂启动、不挂 job、不删旧读口/旧服务/旧用例（等表真删、S4 上线后再删）。
 *
 * **跑完必须同笔确认迁移不再建这五张表**（`migrateAnalysisSchema` 是每次启动都跑的 ensure，
 * 建表语句留在那里，脚本删完下次启动就会把它们建回来——这是本步最容易漏的一条）。
 *
 * 幂等：表不在就报 0 并跳过；连跑两次，第二次全 0、无删除、退出 0。
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** 依赖顺序：验证 → 预测 → 账本 → 时间轴 → 摘要（时间轴与摘要引用运行/摘要）。 */
const RETIRED_TABLES = [
  'mi_analysis_prediction_verifications',
  'mi_analysis_predictions',
  'mi_analysis_prediction_ledger',
  'mi_analysis_timeline',
  'mi_analysis_summaries'
] as const

const [dbPath, ...flags] = process.argv.slice(2)
if (dbPath === undefined) {
  console.error('用法：retire-legacy-analysis-tables.mts <库路径> [--backup-dir <目录>]')
  process.exit(1)
}
const backupFlag = flags.indexOf('--backup-dir')
const databasePath = resolve(dbPath)
if (!existsSync(databasePath)) {
  console.error(`库不存在：${databasePath}`)
  process.exit(1)
}
const backupDir = backupFlag >= 0 && flags[backupFlag + 1] !== undefined
  ? resolve(flags[backupFlag + 1]!)
  : join(dirname(databasePath), 'backups')

function tableExists(db: DatabaseSync, table: string): boolean {
  return db.prepare("select 1 as present from sqlite_master where type='table' and name=?").get(table) !== undefined
}

function countOf(db: DatabaseSync, table: string): number {
  if (!tableExists(db, table)) return 0
  const row = db.prepare(`select count(*) as count from ${table}`).get() as Record<string, unknown>
  return Number(row.count)
}

function otherTableCounts(db: DatabaseSync): Record<string, number> {
  const names = (db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'").all() as Record<string, unknown>[])
    .map((row) => String(row.name))
    .filter((name) => !(RETIRED_TABLES as readonly string[]).includes(name))
  const counts: Record<string, number> = {}
  for (const name of names) counts[name] = countOf(db, name)
  return counts
}

const db = new DatabaseSync(databasePath)
try {
  // 1. 先把 WAL 收进主文件：备份与行数都以这一刻为准。
  db.exec('pragma wal_checkpoint(truncate)')

  // 2. 整库备份（同目录 backups/，名字带 UTC 时刻）。
  mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = join(backupDir, `market-analysis-${stamp}.sqlite`)
  copyFileSync(databasePath, backupPath)
  const backupBytes = statSync(backupPath).size

  // 3. 五张表逐张报数；其余表先记一份行数，删完要对得上。
  const before = Object.fromEntries(RETIRED_TABLES.map((table) => [table, countOf(db, table)]))
  const othersBefore = otherTableCounts(db)

  // 4. 按依赖顺序删；表不在就跳过（幂等）。
  const dropped: string[] = []
  const skipped: string[] = []
  db.exec('begin immediate')
  try {
    for (const table of RETIRED_TABLES) {
      if (!tableExists(db, table)) {
        skipped.push(table)
        continue
      }
      db.exec(`drop table if exists ${table}`)
      dropped.push(table)
    }
    db.exec('commit')
  } catch (error) {
    try { db.exec('rollback') } catch { /* 保留原始失败 */ }
    throw error
  }

  // 5. 对账：五表 0 命中；其余表行数一行不差。
  const hits = (db.prepare("select name from sqlite_master where type in ('table','index') and name in (?,?,?,?,?)").all(...RETIRED_TABLES) as Record<string, unknown>[])
    .map((row) => String(row.name))
  const othersAfter = otherTableCounts(db)
  const changedTables = Object.keys(othersBefore).filter((name) => othersBefore[name] !== othersAfter[name])

  const report = {
    database: databasePath,
    backup: { path: backupPath, bytes: backupBytes },
    rows: before,
    dropped,
    skipped,
    verification: { remaining: hits, changedTables, ok: hits.length === 0 && changedTables.length === 0 }
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.verification.ok) process.exit(1)
} finally {
  db.close()
}
