import type { DatabaseSync } from 'node:sqlite'

import { marketCalendarPublicPolicy } from '../../../contracts/macro/marketCalendarQueryContracts'
import { calendarStandardTablePolicy, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { fredSeriesFor } from './fredIndicatorYoY'
import { planCalendarStandardValueMerge, recordCalendarStandardValueAudit } from './calendarStandardValueMerge'

/**
 * **历史补值**（管欠账，管未来的是补值扫描）。
 *
 * 为什么需要单独一笔：回填把「过期且已超 24 小时窗口」的行落成了 `missing` 终态，扫描只扫非终态——
 * 所以 CPI 11-10 那四行**永远不会被扫描问到**。但那不是「这一期没有值」，是我们没去要过。
 *
 * 四条规矩（Chief 2026-11-16，第 4 条 2026-11-21 改）：
 * 1. **只动「该期间确有一期官方观测」的行**；拿不到就维持 `missing`，**不许跳回 `backfilling`**（界面会闪）；
 * 2. **期次严格相等**：9 月的值不能填 10 月；
 * 3. **幂等**：只补空值，跑两遍第二遍 `updated: 0`；
 * 4. **不进扫描节拍**（仍是这条），但**启动判据改成差集，不再用迁移标记**：扫描只扫非终态，
 *    而每期发布过期后都会落成 `missing` 终态——这个形状**每天新来**，标记挡着就永远补不上
 *    （团队规范「Backfills: Gap Or Marker, Never Both」）。每次启动算一次「还有多少行该补」，
 *    为 0 就跳过；有缺口就补，读完仍拿不到的行下轮再试（读不到与「源没给」在这里是两种状态，
 *    不许把前者写成后者）。
 */
export const historicalValueFillPolicy = Object.freeze({
  migrationVersion: 13,
  /** 只有登记过官方序列的码才去要值；没登记的直接跳过，不猜。 */
  skipReasons: Object.freeze(['no-series', 'no-observation', 'period-mismatch'] as const)
})

export type HistoricalValueFillReport = Readonly<{
  scanned: number
  filled: number
  skipped: Readonly<Record<string, number>>
}>

const emptySkips = (): Record<string, number> =>
  Object.fromEntries(historicalValueFillPolicy.skipReasons.map((reason) => [reason, 0]))

/** 该补值的候选行：**fill 与启动闸共用这一处判据**，两处各写一份迟早会漂。 */
function openReleaseRowsAwaitingValue(database: DatabaseSync, today: string): readonly Readonly<{
  country_code: string; metric_key: string; period_key: string; first_scheduled_date: string; values_json: string
}>[] {
  // 状态集合**从契约的闭集派生**，不在这里再抄一份：`published` 与 `cancelled` 之外都是欠账候选。
  const openStatuses = marketCalendarPublicPolicy.releaseStatuses
    .filter((status) => status !== 'published' && status !== 'cancelled')
  return database.prepare(`select country_code, metric_key, period_key, first_scheduled_date, values_json
    from ${calendarStandardTablePolicy.eventsTable}
    where scheduled_date <= ? and row_kind = 'release' and status in (${openStatuses.map(() => '?').join(', ')})
      and (json_extract(values_json, '$.actual') is null
        or trim(cast(json_extract(values_json, '$.actual') as text)) = '')`)
    .all(today, ...openStatuses) as unknown as { country_code: string; metric_key: string; period_key: string
      first_scheduled_date: string; values_json: string }[]
}

export async function fillHistoricalReleaseValues(database: DatabaseSync, input: Readonly<{
  today: string
  nowMs: number
  /**
   * 官方序列读数：给它**目标期次**，返回该期确有观测时的（期次 + 值），否则 `undefined`。
   * 契约里带期次是故意的：只给「最新一条」，调用方就得自己判期次，而「9 月顶 10 月」正是
   * 那类判断最容易走样的地方。
   */
  readLatest: (metricKey: string, periodKey: string) => Promise<Readonly<{ period: string; value: string }> | undefined>
  maximumReads?: number
}>): Promise<HistoricalValueFillReport> {
  const rows = openReleaseRowsAwaitingValue(database, input.today)
  /**
   * **值这一半全部走唯一写入端**（架构师 2026-11-25）：字段级判定与审计在
   * `calendarStandardValueMerge`，行写入走 `upsertCalendarStandardRow`——
   * 原来这里直接 `update … set values_json = ?` 只写 actual，会把同行的 previous/consensus 抹掉，
   * 而且拒绝覆盖的证据（`keep:*`）在这里无处可留。
   *
   * 追加值只给 `actual`：补的就是这一期缺的实际值；其余字段由 upsert 的 `json_patch` 逐字段保留。
   */

  const skips = emptySkips()
  const maximumReads = input.maximumReads ?? 40
  const seen = new Map<string, { period: string; value: string } | undefined>()
  let reads = 0
  let filled = 0
  for (const row of rows) {
    if (fredSeriesFor(row.metric_key) === undefined) { skips['no-series'] += 1; continue }
    // 去重键带期次（只按期次前 7 位）：同一指标的相邻两期是**两件事**，按指标去重会让第二期
    // 永远拿到第一期的读数；而 `2026-10` 与 `2026-M10` 这种同一期的两种写法共用一次请求。
    const key = `${row.metric_key}|${row.period_key.slice(0, 7)}`
    let reading = seen.get(key)
    if (reading === undefined && !seen.has(key)) {
      if (reads >= maximumReads) continue
      reads += 1
      reading = await input.readLatest(row.metric_key, row.period_key)
      seen.set(key, reading)
    }
    if (reading === undefined) { skips['no-observation'] += 1; continue }
    // 期次严格相等：`2026-10` 只认 `2026-10`（季度码取前 7 位比较）。
    if (!reading.period.startsWith(row.period_key.slice(0, 7))) { skips['period-mismatch'] += 1; continue }
    const hasValue = typeof reading.value === 'string' && reading.value.trim() !== ''
    if (!hasValue) skips['empty-value'] = (skips['empty-value'] ?? 0) + 1
    writeOfficialSeriesValue(database, {
      countryCode: row.country_code, metricKey: row.metric_key, periodKey: row.period_key,
      firstScheduledDate: row.first_scheduled_date
    }, hasValue ? reading.value : undefined, input.nowMs)
    if (hasValue) filled += 1
  }
  return { scanned: rows.length, filled, skipped: skips }
}



/**
 * **官方序列值落库的唯一一段**：补值与修订回刷都走它。
 *
 * 值这一半完全交给 `calendarStandardValueMerge`（判定 + 审计），行写入走
 * `upsertCalendarStandardRow`——唯一的写入口。追加值只给 `actual`，其余字段由 upsert 的
 * `json_patch` 逐字段保留（原来这里直接 `update … set values_json = ?` 只写 actual，
 * 会把同行的 previous/consensus 抹掉，且拒绝覆盖的证据无处可留）。
 */
function writeOfficialSeriesValue(database: DatabaseSync, target: Readonly<{
  countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string
}>, value: string | undefined, nowMs: number): boolean {
  const row = database.prepare(`select scheduled_date, scheduled_at, time_precision, identity_kind, source_label,
    series_id, importance, values_json, source_provider_id, source_event_id, parser_version, first_seen_at
    from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ? limit 1`)
    .get(target.countryCode, target.metricKey, target.periodKey, target.firstScheduledDate) as
      Readonly<Record<string, string | null>> | undefined
  if (row === undefined) return false
  const existingValues = (() => {
    try { return JSON.parse(String(row.values_json ?? '{}')) as Partial<Record<'actual' | 'previous' | 'consensus', string>> }
    catch { return {} }
  })()
  const observedAt = new Date(nowMs).toISOString()
  const identity = {
    countryCode: target.countryCode, metricKey: target.metricKey, periodKey: target.periodKey,
    firstScheduledDate: target.firstScheduledDate
  }
  const plan = planCalendarStandardValueMerge({
    database, providerId: officialSeriesRefreshWriterId, sourceEventId: String(row.source_event_id ?? ''),
    parserVersion: officialSeriesRefreshParserVersion, observedAt, identity,
    incoming: { actual: value }, existingValues, fields: ['actual'],
    ...(value === undefined ? {} : { status: 'published' as const })
  })
  upsertCalendarStandardRow(database, {
    countryCode: target.countryCode, metricKey: target.metricKey, periodKey: target.periodKey,
    scheduledDate: String(row.scheduled_date), firstScheduledDate: target.firstScheduledDate,
    ...(row.scheduled_at === null ? {} : { scheduledAt: String(row.scheduled_at) }),
    timePrecision: row.time_precision === 'minute' ? 'minute' : 'date',
    ...(value === undefined ? {} : { status: 'published' as const }),
    ...(row.identity_kind === 'source' ? { identityKind: 'source' as const } : {}),
    ...(row.source_label === null ? {} : { sourceLabel: String(row.source_label) }),
    ...(row.series_id === null ? {} : { seriesId: String(row.series_id) }),
    ...(row.importance === null ? {} : { importance: row.importance as 'high' | 'medium' | 'low' }),
    valueState: plan.valueState,
    valuesJson: JSON.stringify(plan.values),
    sourceProviderId: String(row.source_provider_id), sourceEventId: String(row.source_event_id),
    parserVersion: String(row.parser_version), observedAt, firstSeenAt: String(row.first_seen_at)
  })
  recordCalendarStandardValueAudit({
    database, providerId: officialSeriesRefreshWriterId, sourceEventId: String(row.source_event_id),
    parserVersion: officialSeriesRefreshParserVersion, observedAt, identity, incoming: { actual: value }, plan,
    fields: ['actual']
  })
  /**
   * 状态推进是**生命周期**，不是值合并：`upsertCalendarStandardRow` 的冲突分支不写 `status`
   * （它只合并值、来源与时刻），所以「拿到实际值 → published」这一步仍由这里显式做。
   * 拿不到值时不推进（源没给这一期 ≠ 我们没写）。
   */
  if (value !== undefined) {
    database.prepare(`update ${calendarStandardTablePolicy.eventsTable} set status = 'published'
      where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?`)
      .run(target.countryCode, target.metricKey, target.periodKey, target.firstScheduledDate)
  }
  return true
}

/** 官方序列回刷官方源的写入方：**不是**某个采集源，是 FRED 这条官方序列（审计里要认得出它）。 */
export const officialSeriesRefreshWriterId = 'fred-rates-liquidity' as const
export const officialSeriesRefreshParserVersion = 'official-series-revision-refresh-v1' as const

export type ReleaseValueRefreshReport = Readonly<{
  scanned: number
  refreshed: number
  unchanged: number
  skipped: Readonly<Record<string, number>>
}>

/**
 * **修订回刷**：官方序列（FRED）已经修订了刚发布的那一期，库里那一行还是修订前的值 → 覆盖它。
 *
 * 为什么是「刚发布那一期」而不是全表比差（架构师 2026-11-25）：补值原来打算在启动时扫全表
 * 逐行比差，那是 5 次/60 秒的额度下必然炸掉的读法。**信号只有一处**：官方发布对同一期的
 * 第二次写入（BEA 腿今晚 13:31Z 那两条）——发布落地时只对**那一期**重读一次序列。
 *
 * 覆盖走 `writeOfficialSeriesValue`：判定与审计在 `calendarStandardValueMerge`、行写入在
 * `upsertCalendarStandardRow`，与补值同一条路；状态保持 `published`（不许为了重填改回
 * `backfilling`，界面会闪）。
 */
export async function refreshReleaseValuesForPeriod(database: DatabaseSync, input: Readonly<{
  period: string
  readSeries: (metricKey: string) => Promise<ReadonlyMap<string, string>>
  nowMs: number
  metricKeys?: readonly string[]
  onError?: (message: string) => void
}>): Promise<ReleaseValueRefreshReport> {
  const period = input.period.slice(0, 7)
  const rows = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date, values_json
    from ${calendarStandardTablePolicy.eventsTable}
    where row_kind = 'release' and status = 'published' and substr(period_key, 1, 7) = ?
      and json_extract(values_json, '$.actual') is not null
      and trim(cast(json_extract(values_json, '$.actual') as text)) <> ''`).all(period) as unknown as ReadonlyArray<{
        country_code: string; metric_key: string; period_key: string; first_scheduled_date: string; values_json: string
      }>
  const skips: Record<string, number> = { 'no-series': 0, 'read-failed': 0, 'no-observation': 0 }
  const wanted = input.metricKeys === undefined ? undefined : new Set(input.metricKeys)
  const byMetric = new Map<string, typeof rows[number][]>()
  for (const row of rows) {
    if (wanted !== undefined && !wanted.has(row.metric_key)) continue
    if (fredSeriesFor(row.metric_key) === undefined) { skips['no-series'] = (skips['no-series'] ?? 0) + 1; continue }
    const bucket = byMetric.get(row.metric_key)
    if (bucket === undefined) byMetric.set(row.metric_key, [row])
    else bucket.push(row)
  }
  let scanned = 0
  let refreshed = 0
  let unchanged = 0
  for (const [metricKey, bucket] of byMetric) {
    let series: ReadonlyMap<string, string>
    try {
      series = await input.readSeries(metricKey)
    } catch (error) {
      skips['read-failed'] = (skips['read-failed'] ?? 0) + bucket.length
      input.onError?.(`官方序列回刷读取失败：${(error as Error)?.message ?? 'unknown'}`)
      continue
    }
    for (const row of bucket) {
      scanned += 1
      const officialValue = series.get(period)
      if (officialValue === undefined) { skips['no-observation'] = (skips['no-observation'] ?? 0) + 1; continue }
      const stored = (JSON.parse(row.values_json) as { actual?: unknown }).actual
      if (typeof stored === 'string' && stored === officialValue) { unchanged += 1; continue }
      writeOfficialSeriesValue(database, {
        countryCode: row.country_code, metricKey: row.metric_key, periodKey: row.period_key,
        firstScheduledDate: row.first_scheduled_date
      }, officialValue, input.nowMs)
      refreshed += 1
    }
  }
  return { scanned, refreshed, unchanged, skipped: skips }
}

/** 发布落地时**那一期**是哪个：只读最新一条已发布的官方发布修订，不做全表扫。 */
export function landedReleasePeriod(database: DatabaseSync): string | undefined {
  const row = database.prepare(`select period_key from mi_macro_calendar_revisions
    where lifecycle_state = 'released' and revision_kind = 'official-release'
    order by detected_at_ms desc limit 1`).get() as { period_key?: string } | undefined
  return row?.period_key?.slice(0, 7)
}

/** 启动入口：带迁移标记，只跑一次；失败不留半标记（与回放同一套语义）。 */
export function ensureHistoricalValuesFilled(database: DatabaseSync, input: Readonly<{
  today: string
  nowMs: number
  readLatest: (metricKey: string, periodKey: string) => Promise<Readonly<{ period: string; value: string }> | undefined>
}>): Promise<boolean> {
  return (async () => {
    try {
      // 老库里的标记行同笔清掉：留着会让下一个人以为这条还受版本闸控制。
      // 迁移表可能不存在（启动链里有先例），清理是附带动作，缺表不是错误。
      if (database.prepare("select 1 from sqlite_master where type = 'table' and name = 'mi_macro_calendar_migrations'").get() !== undefined) {
        database.prepare('delete from mi_macro_calendar_migrations where version = ?')
          .run(historicalValueFillPolicy.migrationVersion)
      }
      // **判据是当前缺口**：还有「已过排期、没发布/没取消、`values_json` 里没有 actual」的行才跑。
      // 为 0 就直接返回——不扫描、不读官方序列。每期发布过期后都会落成 `missing` 终态，
      // 所以这个形状每天新来，标记挡着就永远补不上（团队规范「Backfills: Gap Or Marker」）。
      if (openReleaseRowsAwaitingValue(database, input.today).length === 0) return false
      const report = await fillHistoricalReleaseValues(database, input)
      console.warn(`[macro-calendar] 历史补值：扫描 ${report.scanned} 行、补上 ${report.filled} 行、跳过 ${JSON.stringify(report.skipped)}`)
      return true
    } catch (error) {
      console.warn(`[macro-calendar] 历史补值失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
      return false
    }
  })()
}
