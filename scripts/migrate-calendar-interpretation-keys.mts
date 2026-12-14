/**
 * 一次性迁移：解读表的旧键形状 → 标准表 UUID（用户 2026-12-13）。
 *
 * 用法（真库只读一次、写一次，幂等）：
 *   node --experimental-strip-types scripts/migrate-calendar-interpretation-keys.mts --db "<calendar.sqlite>" [--apply]
 *
 * 规矩：
 * 1. **先导出 INSERT 语句备份**，导出行数与待迁移行数不等就**中断**（上次那 4 行就是因为过滤条件写错、等于没备份）；
 * 2. 不加 `--apply` 只做演练（打印会改几条，不写库）；
 * 3. `text`/`state`/`failure_code` 一个字不动，只改 `event_key`。
 */
import { writeFileSync } from 'node:fs'

import { openSqliteDatabase } from '../platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '../platform/storage/sqlite/tempDirectoryReadiness'
import {
  isEventKeyUuidShaped, legacyInterpretationIdentityOf, legacyInterpretationRowsOf,
  migrateLegacyInterpretationKeys
} from '../products/market-intelligence/service/intelligence/macro-calendar/interpretation/calendarInterpretationKeyMigration.ts'

const args = process.argv.slice(2)
const dbIndex = args.indexOf('--db')
const dbPath = dbIndex === -1 ? undefined : args[dbIndex + 1]
const apply = args.includes('--apply')
if (dbPath === undefined) {
  console.error('missing --db <path to macro-calendar.sqlite>')
  process.exit(2)
}

// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()
// 等待窗口走统一入口的默认值（5 秒），不在脚本里另写一个数。
const database = openSqliteDatabase(dbPath)
const legacy = legacyInterpretationRowsOf(database)
console.log(JSON.stringify({ stage: 'scan', legacy: legacy.length, apply }))

if (legacy.length === 0) {
  console.log(JSON.stringify({ stage: 'done', migrated: 0, merged: 0, note: 'no legacy rows' }))
  process.exit(0)
}

/** 备份：逐行 INSERT（含所有列，含 delivered_json 若存在），写到 /tmp，打印行数。 */
const columns = (database.prepare('pragma table_info(mi_macro_calendar_event_interpretation)').all() as
  Array<{ name: string }>).map((column) => column.name)
const statements = legacy.map((row) => {
  const values = database.prepare(`select ${columns.map((name) => `"${name}"`).join(', ')}
    from mi_macro_calendar_event_interpretation where event_key = ? and data_key = ? and locale = ?`)
    .get(row.eventKey, row.dataKey, row.locale) as Record<string, unknown>
  const body = columns.map((name) => {
    const value = values[name]
    if (value === null || value === undefined) return 'NULL'
    return `'${String(value).replace(/'/gu, "''")}'`
  }).join(', ')
  return `INSERT INTO mi_macro_calendar_event_interpretation (${columns.join(', ')}) VALUES (${body});`
})
const backupPath = `/tmp/ox-interpretation-legacy-keys-${new Date().toISOString().replace(/[:.]/gu, '-')}.sql`
writeFileSync(backupPath, `${statements.join('\n')}\n`, 'utf8')
console.log(JSON.stringify({ stage: 'backup', path: backupPath, exported: statements.length, expected: legacy.length }))
if (statements.length !== legacy.length) {
  console.error('backup row count mismatch — aborting without writing')
  process.exit(3)
}
for (const row of legacy) {
  const identity = legacyInterpretationIdentityOf(row.eventKey)
  console.log(JSON.stringify({ stage: 'legacy', eventKey: row.eventKey,
    metricKey: identity?.metricKey, periodKey: identity?.periodKey,
    uuidShaped: isEventKeyUuidShaped(row.eventKey) }))
}

if (!apply) {
  console.log(JSON.stringify({ stage: 'dry-run', wouldMigrate: legacy.length }))
  process.exit(0)
}

const outcome = migrateLegacyInterpretationKeys(database)
console.log(JSON.stringify({ stage: 'applied', ...outcome }))
const remaining = legacyInterpretationRowsOf(database)
console.log(JSON.stringify({ stage: 'verify', remainingLegacy: remaining.length,
  uuidShapedRows: Number((database.prepare(
    `select count(*) as n from mi_macro_calendar_event_interpretation where length(event_key) = 36`).get() as { n: number }).n) }))
database.close()
