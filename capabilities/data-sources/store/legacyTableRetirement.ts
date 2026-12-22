import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 退役旧分析表的核心（S5 一次性脚本复用；`capabilities/data-sources/tools/retire-legacy-analysis-tables.mts` 只是它的 CLI）。
 *
 * 顺序就是安全顺序，别在调用处调换：
 * `wal_checkpoint(truncate)` → 整库备份 → 五张表逐张 `count(*)` → 按依赖顺序 `DROP` →
 * `sqlite_master` 五表 0 命中 + 其余表行数前后一致。
 *
 * 幂等：表不在就报 0 并跳过；连跑两次第二次全 0、不删任何东西。
 *
 * **跑完必须同笔确认迁移不再建这五张表**：`migrateAnalysisSchema` 是每次启动都跑的 ensure，
 * 建表语句留在那里，脚本删完下次启动就会把它们建回来。
 */
export const RETIRED_ANALYSIS_TABLES = [
  'mi_analysis_prediction_verifications',
  'mi_analysis_predictions',
  'mi_analysis_prediction_ledger',
  'mi_analysis_timeline',
  'mi_analysis_summaries'
] as const

export type LegacyRetirementReport = Readonly<{
  database: string
  backup: Readonly<{ path: string; bytes: number }>
  rows: Readonly<Record<string, number>>
  dropped: readonly string[]
  skipped: readonly string[]
  verification: Readonly<{ remaining: readonly string[]; changedTables: readonly string[]; ok: boolean }>
}>

function tableExists(db: DatabaseSync, table: string): boolean {
  return db.prepare("select 1 as present from sqlite_master where type='table' and name=?").get(table) !== undefined
}

function countOf(db: DatabaseSync, table: string): number {
  if (!tableExists(db, table)) return 0
  const row = db.prepare(`select count(*) as count from ${table}`).get() as Record<string, unknown>
  return Number(row.count)
}

function otherTableCounts(db: DatabaseSync): Record<string, number> {
  const retired: readonly string[] = RETIRED_ANALYSIS_TABLES
  const names = (db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'").all() as Record<string, unknown>[])
    .map((row) => String(row.name))
    .filter((name) => !retired.includes(name))
  const counts: Record<string, number> = {}
  for (const name of names) counts[name] = countOf(db, name)
  return counts
}

export function retireLegacyAnalysisTables(input: Readonly<{
  databasePath: string
  /** 默认与库同目录的 `backups/`。 */
  backupDir?: string
  /** 备份文件名里的时刻；不传就用现在（用例注入固定值）。 */
  now?: () => string
}>): LegacyRetirementReport {
  if (!existsSync(input.databasePath)) throw new Error(`database-not-found:${input.databasePath}`)
  const backupDir = input.backupDir ?? join(dirname(input.databasePath), 'backups')
  const stamp = (input.now?.() ?? new Date().toISOString()).replace(/[:.]/g, '-')

  // 统一入口：`busy_timeout` 与 WAL 只有一份实现（`sqliteOpenPathBoundary` 守卫拦裸开）。
  const db = openSqliteDatabase(input.databasePath)
  try {
    // 1. 先把 WAL 收进主文件：备份与行数都以这一刻为准。
    db.exec('pragma wal_checkpoint(truncate)')

    // 2. 整库备份：备份不成功，后面一步都不做。
    mkdirSync(backupDir, { recursive: true })
    const backupPath = join(backupDir, `market-analysis-${stamp}.sqlite`)
    copyFileSync(input.databasePath, backupPath)
    const backupBytes = statSync(backupPath).size

    // 3. 先报数（删完再数就永远是 0），其余表留一份对照。
    const rows = Object.fromEntries(RETIRED_ANALYSIS_TABLES.map((table) => [table, countOf(db, table)])) as Record<string, number>
    const othersBefore = otherTableCounts(db)

    // 4. 按依赖顺序删；表不在就跳过（幂等）。
    const dropped: string[] = []
    const skipped: string[] = []
    const retired: readonly string[] = RETIRED_ANALYSIS_TABLES
    db.exec('begin immediate')
    try {
      for (const table of retired) {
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
    const remaining = (db.prepare("select name from sqlite_master where type in ('table','index') and name in (?,?,?,?,?)").all(...retired) as Record<string, unknown>[])
      .map((row) => String(row.name))
    const othersAfter = otherTableCounts(db)
    const changedTables = Object.keys(othersBefore).filter((name) => othersBefore[name] !== othersAfter[name])

    return Object.freeze({
      database: input.databasePath,
      backup: Object.freeze({ path: backupPath, bytes: backupBytes }),
      rows: Object.freeze(rows),
      dropped: Object.freeze(dropped),
      skipped: Object.freeze(skipped),
      verification: Object.freeze({
        remaining: Object.freeze(remaining),
        changedTables: Object.freeze(changedTables),
        ok: remaining.length === 0 && changedTables.length === 0
      })
    })
  } finally {
    db.close()
  }
}
