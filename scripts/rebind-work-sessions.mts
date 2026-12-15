#!/usr/bin/env node
/**
 * 一次性重绑：把未终态 work/call 里的旧 bot id 换成当前 id（2026-12-10）。
 *
 * 用法（**默认 dry-run，只打印计划，不改库**）：
 *
 *   node scripts/rebind-work-sessions.mts --db <coordination.sqlite> \
 *        --log <app.log> [--apply] [--backup <path>]
 *
 * 顺序（脚本自己做，不靠人记）：
 *   1. wal_checkpoint(TRUNCATE) —— 先把 WAL 合回主库，备份才是完整的
 *   2. 整库备份（默认 `<db>.bak-<时间戳>`），打印路径与大小
 *   3. 只读算出计划：按表/列分组打印「表 行主键 列 旧值 → 新值」，以及无法匹配的旧 id
 *   4. `--apply` 才写：单事务，写后对账受影响行数
 *   5. 再跑一次必须 0 行变更（幂等）
 *
 * 前置：**应用必须停着**（DSH 正在写这本库时不许动）。
 */
import { copyFileSync, readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'

import { openSqliteDatabase } from '../platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '../platform/storage/sqlite/tempDirectoryReadiness'
import {
  applyWorkRebind,
  parseResetMapping,
  planWorkRebind
} from '../platform/desktop/main/bypassEmbed/bypassEmbedWorkRebind.ts'

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}
const has = (name: string): boolean => args.includes(`--${name}`)

const databasePath = flag('db')
const logPath = flag('log')
if (databasePath === undefined || logPath === undefined) {
  console.error('rebind-work-sessions: 缺参数。用法：--db <coordination.sqlite> --log <app.log> [--apply] [--backup <path>]')
  process.exit(1)
}

const mapping = parseResetMapping(readFileSync(logPath, 'utf8').split('\n'))
if (mapping.size === 0) {
  console.error('rebind-work-sessions: 日志里没有 session-reset（from→to），没有映射就无法重绑；先确认日志路径。')
  process.exit(1)
}
console.log(`rebind-work-sessions: 映射 ${mapping.size} 条（旧 id → 当前 id）`)

// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()
/** 不是应用在跑时打开的写连接：先 checkpoint 再备份，备份才是完整的一本。 */
const database = openSqliteDatabase(databasePath)
database.exec('pragma wal_checkpoint(truncate)')

const backupPath = flag('backup') ?? `${databasePath}.bak-${new Date().toISOString().replace(/[:.]/gu, '-')}`
copyFileSync(databasePath, backupPath)
const backupSize = statSync(backupPath).size
console.log(`rebind-work-sessions: 备份 ${basename(backupPath)}（${backupSize} 字节）`)

const plan = planWorkRebind(database as never, mapping)
console.log(`rebind-work-sessions: 计划改动 ${plan.updates.length} 行；无法匹配 ${plan.unmatched.length} 处`)
for (const [group, count] of Object.entries(plan.counts).sort()) {
  console.log(`  ${group}: ${count}`)
}
for (const update of plan.updates) {
  console.log(`  ${update.table} ${update.key} ${update.column}: ${update.from} → ${update.to}`)
}
for (const row of plan.unmatched) {
  console.log(`  [unmatched] ${row.table} ${row.key} ${row.column} = ${row.value}`)
}

if (!has('apply')) {
  console.log('rebind-work-sessions: dry-run 结束，没有写库。加 --apply 才执行。')
  database.close()
  process.exit(0)
}

const written = applyWorkRebind(database as never, plan)
const after = planWorkRebind(database as never, mapping)
console.log(`rebind-work-sessions: 已写入 ${written} 行；重算计划 ${after.updates.length} 行（应为 0）`)
database.close()
if (after.updates.length !== 0) {
  console.error('rebind-work-sessions: 写后仍有可改行，重绑没有收敛；不要重跑，先查原因。')
  process.exit(2)
}
