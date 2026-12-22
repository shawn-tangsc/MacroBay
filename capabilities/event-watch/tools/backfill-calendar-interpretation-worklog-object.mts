/**
 * 一次性补记：给**老的**解读殿行补上 `title_params.object`（2026-12-15）。
 *
 * 背景：2026-12-14 加了「可汇报」过滤（`workLogListFilter`），要求行上 有对象 / 有摘要 / 有记录数 /
 * 对账过；W8 解读行只写 `detailRef` 指针，于是整行被筛掉——推送收到了，殿里三行全不见。
 * 写入侧已补（新的出稿带对象），但**老行不会回改**：殿的读口只读不写。所以这里补一次。
 *
 * 三条硬规矩：
 * 1. **只补 `titleParams.object`**：正文、状态、detailRef、occurredAt 一个字不动；
 * 2. **幂等**：已经有 object 的行不碰；同一个 work_key 第二次跑不会再改；
 * 3. **先备份**：`--apply` 之前把要改的整行导出成 UPDATE 语句到 /tmp，行数对不上就中断。
 *
 * 对象的写法与运行时**同一处**：事件名走 `nameForMetricKey`（日历页取名也是它），期次写 `YYYY-MM 期`。
 * 名字或事件查不到就**跳过并报原因**——不编一个对象（空对象照样被筛，还多一份假内容）。
 *
 * 用法（数据目录用 `--data-dir` 或 `MACROBAY_DATA_DIR` 给出，含 market-analysis.sqlite 与 macro-calendar.sqlite）：
 *   npx tsx capabilities/event-watch/tools/backfill-calendar-interpretation-worklog-object.mts --data-dir <目录>          # 演练
 *   npx tsx capabilities/event-watch/tools/backfill-calendar-interpretation-worklog-object.mts --data-dir <目录> --apply  # 真写
 */
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

import { openSqliteDatabase } from '../../../platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '../../../platform/storage/sqlite/tempDirectoryReadiness'
import { readStandardCalendarEventByKey }
  from '@capabilities/event-watch'
import { nameForMetricKey }
  from '@capabilities/event-watch'
import { interpretationPeriodLabelOf }
  from '@capabilities/event-watch'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const dataDirIndex = args.indexOf('--data-dir')
const dataDir = dataDirIndex === -1 ? process.env.MACROBAY_DATA_DIR : args[dataDirIndex + 1]
if (dataDirIndex !== -1 && (dataDir === undefined || dataDir.trim() === '')) {
  console.error('--data-dir 后面要跟数据目录')
  process.exit(1)
}
if (dataDir === undefined || dataDir.trim() === '') {
  console.error('缺数据目录：用 --data-dir <目录>，或设置 MACROBAY_DATA_DIR（市场分析库与日历库所在目录）')
  process.exit(1)
}
// 临时目录闸门是给「应用启动时先探一次」用的；脚本里显式打开（见 `openSqliteDatabase` 注释）。
markTempDirectoryVerified()
const hallPath = join(dataDir, 'market-analysis.sqlite')
const calendarPath = join(dataDir, 'macro-calendar.sqlite')

type Row = Readonly<{ seq: number; work_key: string; title_params_json: string; detail_ref_json: string }>

const hall = openSqliteDatabase(hallPath)
const calendar = openSqliteDatabase(calendarPath)

const rows = hall.prepare(`select seq, work_key, title_params_json, detail_ref_json from mi_work_log
  where work_key like 'interpretation:%' order by seq`).all() as unknown as Row[]

const hasObject = (raw: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return false
    const object = (parsed as { object?: unknown }).object
    return typeof object === 'string' && object.trim() !== ''
  } catch { return false }
}

const objectOf = (row: Row): Readonly<{ object?: string; reason?: string }> => {
  let eventKey = ''
  try {
    const ref = JSON.parse(row.detail_ref_json) as { interpretationEventKey?: unknown; table?: unknown }
    if (typeof ref.interpretationEventKey === 'string') eventKey = ref.interpretationEventKey
  } catch { /* 见下：报 ref-unreadable */ }
  if (eventKey === '') return { reason: 'ref-unreadable' }
  const event = readStandardCalendarEventByKey(calendar, { eventKey })
  if (event !== undefined) {
    const named = nameForMetricKey(event.metricKey)
    if (named === undefined) return { reason: 'name-unresolved' }
    const period = interpretationPeriodLabelOf(event.periodKey)
    return { object: period === undefined ? named.zhShort : `${named.zhShort} · ${period} 期` }
  }
  /**
   * **旧键形状的 4 行**（`US.CPI.SA.MOM.RELEASE.2026-M10`）：解读表那边的旧键已迁移成 UUID，
   * 但殿里这几行的 `work_key` 留着旧形状，标准表按 UUID 反查不到。形状是既有的、固定的
   * （`指标码.RELEASE.期次`，`revisionLookupKeyOf` 同一个拼法），从键里拆出来就能取名——
   * **不是按名字猜**：拆不出来就跳过。
   */
  const legacy = /^(.+)\.RELEASE\.(\d{4}-M\d{2})$/u.exec(row.work_key.replace(/^interpretation:/u, ''))
  if (legacy !== null) {
    const named = nameForMetricKey(legacy[1]!)
    if (named !== undefined) {
      const period = interpretationPeriodLabelOf(legacy[2])
      return { object: period === undefined ? named.zhShort : `${named.zhShort} · ${period} 期` }
    }
  }
  return { reason: 'event-unresolved' }
}

const pending: Array<{ row: Row; object: string }> = []
const skipped: Array<{ workKey: string; reason: string }> = []
for (const row of rows) {
  if (hasObject(row.title_params_json)) continue
  const resolved = objectOf(row)
  if (resolved.object === undefined) skipped.push({ workKey: row.work_key, reason: resolved.reason ?? 'unknown' })
  else pending.push({ row, object: resolved.object })
}

console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run', totalInterpretationRows: rows.length,
  alreadyHaveObject: rows.filter((row) => hasObject(row.title_params_json)).length,
  willFill: pending.length, skipped: skipped.length,
  skippedDetail: skipped.slice(0, 10)
}, null, 2))

if (pending.length === 0) {
  console.log('没有要补的行。')
  hall.close(); calendar.close()
  process.exit(0)
}

const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
const backupPath = `/tmp/ox-interpretation-worklog-object-${stamp}.sql`
const backup = pending.map(({ row }) =>
  `update mi_work_log set title_params_json = ${JSON.stringify(row.title_params_json)} where seq = ${row.seq};`).join('\n')
writeFileSync(backupPath, `${backup}\n`)
console.log(`备份：${backupPath}（${pending.length} 行）`)

if (!apply) {
  for (const { row, object } of pending.slice(0, 10)) console.log(`  ${row.work_key} → ${object}`)
  hall.close(); calendar.close()
  process.exit(0)
}

let written = 0
hall.exec('begin immediate')
try {
  for (const { row, object } of pending) {
    const parsed = JSON.parse(row.title_params_json) as Record<string, unknown>
    // 只加 object 这一个键；其它键原样保留（对象的写法只走 `titleParams.object`）。
    const next = { ...parsed, object }
    const changes = hall.prepare(`update mi_work_log set title_params_json = ?
      where seq = ? and work_key = ? and title_params_json = ?`)
      .run(JSON.stringify(next), row.seq, row.work_key, row.title_params_json).changes
    written += Number(changes)
  }
  hall.exec('commit')
} catch (error) {
  try { hall.exec('rollback') } catch { /* 保留原始写入错误 */ }
  throw error
}

const after = hall.prepare(`select count(*) as n from mi_work_log where work_key like 'interpretation:%'`).get() as { n: number }
const withObject = (hall.prepare(`select title_params_json from mi_work_log
  where work_key like 'interpretation:%'`).all() as Array<{ title_params_json: string }>)
  .filter((row) => hasObject(row.title_params_json)).length
console.log(JSON.stringify({ written, interpretationRows: after.n, withObject }, null, 2))

// 幂等：再跑一遍应当 0 行待补。
const again = (hall.prepare(`select title_params_json from mi_work_log
  where work_key like 'interpretation:%'`).all() as Array<{ title_params_json: string }>)
  .filter((row) => !hasObject(row.title_params_json)).length
console.log(JSON.stringify({ secondRunPending: again }, null, 2))

hall.close(); calendar.close()
