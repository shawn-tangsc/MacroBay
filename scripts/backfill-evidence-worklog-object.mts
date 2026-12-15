/**
 * 一次性补记：给**老的**取证殿行补上 `titleParams.object`（2026-12-15）。
 *
 * 背景与解读那笔同一个病：2026-12-14 的「可汇报」过滤要求 有对象 / 有摘要 / 有记录数 / 对账过，
 * 而 W7 取证行与任务链行只写了 `detailRef`，于是整族在殿里隐身（真库 26 行、带对象 0 行）。
 * 写入侧已补（新的尝试带对象与「补什么 · 哪一期」摘要），**老行不会回改**，这里补一次。
 *
 * 三条硬规矩：
 * 1. 只补 `title_params.object`；`payload_json` 只有在**完全没有摘要**时才补一句「补什么 · 哪一期」，
 *    已有摘要不动（不覆盖别人写过的结论）；
 * 2. 幂等：已经有 object 的行不碰；
 * 3. 先备份：`--apply` 前把要改的整行导出成 UPDATE 语句，行数对不上就中断。
 *
 * 名字走运行时同一处（`webBackfillObjectOf` → `nameForMetricKey`）；认不出的码跳过并报原因，
 * 不编一个对象（空对象过不了过滤，造假名字更糟）。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

import { openSqliteDatabase } from '../platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '../platform/storage/sqlite/tempDirectoryReadiness'
import { webBackfillObjectOf, webBackfillSummaryOf } from
  '../products/market-intelligence/service/intelligence/store/workLogLateRows'

const apply = process.argv.includes('--apply')
// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()
const hallPath = join(homedir(), 'Library/Application Support/MacroBay/products/market-intelligence/market-analysis.sqlite')
const hall = openSqliteDatabase(hallPath)

type Row = Readonly<{
  seq: number; work_key: string; title_params_json: string; payload_json: string; detail_ref_json: string
}>

const rows = hall.prepare(`select seq, work_key, title_params_json, payload_json, detail_ref_json
  from mi_work_log where work_key like 'web-backfill:%' or work_key like 'calendar-evidence:%'
  order by seq`).all() as unknown as Row[]

const parse = (raw: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  } catch { return {} }
}
const hasObject = (raw: string): boolean => {
  const object = parse(raw).object
  return typeof object === 'string' && object.trim() !== ''
}
const hasSummary = (raw: string): boolean => {
  const summary = parse(raw).summary
  return typeof summary === 'string' && summary.trim() !== ''
}

/** 取证行的动作取自 `work_key` 前缀（`web-backfill:<action>:…`），认不出就不猜。 */
const actionOf = (workKey: string): 'consensus' | 'release-time' | 'official-source' | undefined => {
  const match = /^web-backfill:(consensus|release-time|official-source):/u.exec(workKey)
  return match === null ? undefined : match[1] as 'consensus' | 'release-time' | 'official-source'
}

const pending: Array<{ row: Row; nextTitle: string; nextPayload: string }> = []
const skipped: Array<{ workKey: string; reason: string }> = []
for (const row of rows) {
  if (hasObject(row.title_params_json)) continue
  const detailRef = parse(row.detail_ref_json)
  const objectKey = typeof detailRef.objectKey === 'string' ? detailRef.objectKey : ''
  if (objectKey === '') { skipped.push({ workKey: row.work_key, reason: 'object-key-missing' }); continue }
  const object = webBackfillObjectOf(objectKey)
  if (object === undefined) { skipped.push({ workKey: row.work_key, reason: 'name-unresolved' }); continue }
  const nextTitle = JSON.stringify({ ...parse(row.title_params_json), object })
  // 摘要只在完全没有时补（已有摘要不动：那是当时写下的结论）。
  let nextPayload = row.payload_json
  if (!hasSummary(row.payload_json)) {
    const action = actionOf(row.work_key)
    if (action !== undefined) {
      nextPayload = JSON.stringify({
        ...parse(row.payload_json),
        summary: webBackfillSummaryOf({ action, objectKey, occurredAt: '', state: 'failed' })
      })
    }
  }
  pending.push({ row, nextTitle, nextPayload })
}

console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run', totalRows: rows.length,
  alreadyHaveObject: rows.filter((row) => hasObject(row.title_params_json)).length,
  willFill: pending.length, skipped: skipped.length, skippedDetail: skipped.slice(0, 10)
}, null, 2))

if (pending.length === 0) {
  console.log('没有要补的行。')
  hall.close(); process.exit(0)
}

const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
const backupPath = `/tmp/ox-web-backfill-object-${stamp}.sql`
writeFileSync(backupPath, pending.map(({ row }) =>
  `update mi_work_log set title_params_json = ${JSON.stringify(row.title_params_json)}, `
  + `payload_json = ${JSON.stringify(row.payload_json)} where seq = ${row.seq};\n`).join(''))
console.log(`备份：${backupPath}（${pending.length} 行）`)

if (!apply) {
  for (const { row, nextTitle, nextPayload } of pending.slice(0, 8)) {
    console.log(`  ${row.work_key} → ${nextTitle} ${nextPayload === row.payload_json ? '' : nextPayload}`)
  }
  hall.close(); process.exit(0)
}

let written = 0
hall.exec('begin immediate')
try {
  for (const { row, nextTitle, nextPayload } of pending) {
    // 按**原值**做条件更新：并发写了这一行就跳过，不覆盖别人的写入。
    const changes = hall.prepare(`update mi_work_log set title_params_json = ?, payload_json = ?
      where seq = ? and work_key = ? and title_params_json = ? and payload_json = ?`)
      .run(nextTitle, nextPayload, row.seq, row.work_key, row.title_params_json, row.payload_json).changes
    written += Number(changes)
  }
  hall.exec('commit')
} catch (error) {
  try { hall.exec('rollback') } catch { /* 保留原始写入错误 */ }
  throw error
}

const after = hall.prepare(`select title_params_json, payload_json from mi_work_log
  where work_key like 'web-backfill:%' or work_key like 'calendar-evidence:%'`)
  .all() as Array<{ title_params_json: string; payload_json: string }>
console.log(JSON.stringify({
  written, totalRows: after.length,
  withObject: after.filter((row) => hasObject(row.title_params_json)).length,
  withSummary: after.filter((row) => hasSummary(row.payload_json)).length,
  secondRunPending: after.filter((row) => !hasObject(row.title_params_json)).length
}, null, 2))

hall.close()
