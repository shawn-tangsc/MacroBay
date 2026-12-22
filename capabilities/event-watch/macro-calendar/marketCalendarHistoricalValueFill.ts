import type { DatabaseSync } from 'node:sqlite'

import { marketCalendarPublicPolicy } from '@capabilities/event-watch/browser'
import { calendarStandardTablePolicy, upsertCalendarStandardRow } from '@capabilities/event-watch/browser'
import { fredSeriesFor } from '@capabilities/event-watch/browser'
import { planCalendarStandardValueMerge, recordCalendarStandardValueAudit } from './calendarStandardValueMerge'
import { calendarNumericJsonFromSourceValues } from '@capabilities/event-watch/browser'
import { calendarNumericUnitHintForMetricKey } from '@capabilities/event-watch/browser'
import { officialExpansionMetricKeys, officialMetricKeyOfEvent } from './marketCalendarOfficialExpansionPolicy'
import { normalizeOfficialPeriodKey } from './marketCalendarOfficialSourceRows'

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
  /**
   * **数值列与展示串同一笔写**（宏观事件分析师 2026-11-27 报的形态）。
   *
   * 这一端以前只写 `values_json`：补值补进来的 `0.29252` 有值，数值列却停在写入方留下的
   * `missing`，于是「与预期/与前值比」一律判不可比。展示串一个字节不改——跨期比较读数值列。
   *
   * 只在**这一笔真的写了值**时算：被 `keep:absent-in-source` / `keep:zero-does-not-overwrite`
   * 挡下的那一笔没有改值，数值列就该保持原样，否则会把没写进去的数报成可用。
   */
  const writtenValue = plan.decisions.actual === 'write' ? plan.values.actual : undefined
  const numeric = (() => {
    if (writtenValue === undefined) return undefined
    const hint = calendarNumericUnitHintForMetricKey(target.metricKey)
    return calendarNumericJsonFromSourceValues({ actual: { displayValue: writtenValue } },
      hint === undefined ? undefined : { unit: hint })
  })()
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
    ...(numeric === undefined ? {} : { numericJson: numeric.json }),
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

export type ReleaseValueReconcileReport = Readonly<{
  scanned: number
  /** 原来没有值、这次补上的（补值）。 */
  filled: number
  /** 原来有值、被官方序列的修订覆盖的（回刷）。 */
  refreshed: number
  unchanged: number
  skipped: Readonly<Record<string, number>>
}>

/**
 * **官方一场发布落地之后**要动的范围：哪一期、哪些码。
 *
 * 信号只有一处（架构师 2026-11-25）：官方发布对同一期的第二次写入。一场发布写成一条
 * `release_group_key`（`US.BEA.PCE.2026-10`），所以「刚落地那一场」= 最新一条已发布修订的
 * 那个组——组里的事件键各自映射成标准码，再按**发布组**展开成整组码。
 *
 * 为什么必须展开：BEA 只发布 PCE 的两个**年率**码，月率那两个码由 FRED 补值填（注册表里
 * `notPublishedMetricKeys` 写着）。不展开的话月率永远缺，卡片四格凑不齐、只能一直停在上一期。
 */
export type LandedReleaseScope = Readonly<{
  /** 统计期（`2026-10`）：卡片要显示的那一期。 */
  period: string
  /**
   * 发布所在月（`2026-11`）：**同步按它查**。
   *
   * 标准表的月视图是按**发布日期**分月的（`listEffectiveMonthAsOf` 的窗口落在 `scheduled_date` 上），
   * 而 10 月那一期是 11-25 发的——按统计期去查会一条都查不到，那正是「发布进不了标准表」的成因。
   */
  releaseMonth: string
  metricKeys: readonly string[]
}>

export function landedReleaseScope(database: DatabaseSync, input: Readonly<{
  /** 只有这条源的落地会调它（BEA 作业的 `updated`）：别的源落地不该动 PCE 那几格。 */
  providerId: string
}>): LandedReleaseScope | undefined {
  const latest = database.prepare(`select release_group_key, period_key, scheduled_date from mi_macro_calendar_revisions
    where revision_kind = 'official-release' and lifecycle_state = 'released' and provider_id = ?
    order by detected_at_ms desc limit 1`).get(input.providerId) as
    { release_group_key?: string | null; period_key?: string; scheduled_date?: string } | undefined
  if (latest?.period_key === undefined) return undefined
  const period = normalizeOfficialPeriodKey(latest.period_key).slice(0, 7)
  const releaseMonth = (latest.scheduled_date ?? latest.period_key).slice(0, 7)
  if (latest.release_group_key === null || latest.release_group_key === undefined) return { period, releaseMonth, metricKeys: [] }
  const rows = database.prepare(`select event_key from mi_macro_calendar_revisions
    where revision_kind = 'official-release' and release_group_key = ?`).all(latest.release_group_key) as unknown as
    ReadonlyArray<{ event_key: string }>
  const metricKeys = new Set<string>()
  for (const row of rows) {
    const metricKey = officialMetricKeyOfEvent(row.event_key)
    if (metricKey === undefined) continue
    for (const key of officialExpansionMetricKeys(metricKey)) metricKeys.add(key)
  }
  return { period, releaseMonth, metricKeys: [...metricKeys] }
}

/**
 * **按「发布涉及的那几个码」把这几个码在库里的行与官方序列对齐**：没有值的补上、有值但与
 * 修订后不同的覆盖掉。
 *
 * 一次发布只读**每个码一次**序列（`readSeries` 回的是最近十几期的「期次 → 值」），所以这
 * 一件事的两半（补值、修订回刷）共用同一次请求：PCE 一家四个码 = 四次请求，一场发布一次。
 * 不扫全表、不按行问（架构师 2026-11-25：5 次/60 秒的额度下扫全表必炸）。
 *
 * 两半都走 `writeOfficialSeriesValue`：判定与审计在 `calendarStandardValueMerge`、行写入在
 * `upsertCalendarStandardRow`；已有值被覆盖时状态保持 `published`（不许为了重填改回
 * `backfilling`，界面会闪）。
 */
export async function reconcileReleaseSeriesValues(database: DatabaseSync, input: Readonly<{
  metricKeys: readonly string[]
  readSeries: (metricKey: string) => Promise<ReadonlyMap<string, string>>
  nowMs: number
  /** 只对这一期做；不给就是这些码在库里的全部行（序列窗口天然有界）。 */
  period?: string
  /**
   * 刚落地那一期：**这一期已经有的值不动**。
   *
   * 两个源给同一格时精度不同（BEA 公布 `3.8`、FRED 的 `pc1` 是 `3.84459`），都允许覆盖就会
   * 每跑一次翻一次、每翻一次写一条审计。这一期以**刚同步进来的官方值**为准；回刷只处理
   * 比它更早的期次——那正是同一场发布会修订的那几个月。
   */
  landedPeriod?: string
  /**
   * 撞上配额就退让：第一次读失败就停掉剩下的码，不硬刷。
   *
   * 启动时这一趟只对齐**一场发布的那一族**（4 个码），但如果额度已经被前面的补值用光，
   * 继续按码重试只会把 429 拉长；留到下一场发布或下次启动再对齐。
   */
  stopAfterReadFailure?: boolean
  onError?: (message: string) => void
}>): Promise<ReleaseValueReconcileReport> {
  const skips: Record<string, number> = { 'no-series': 0, 'read-failed': 0, 'no-observation': 0 }
  const keys = [...new Set(input.metricKeys)]
  if (keys.length === 0) return { scanned: 0, filled: 0, refreshed: 0, unchanged: 0, skipped: skips }
  const period = input.period?.slice(0, 7)
  const rows = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date, values_json,
      status
    from ${calendarStandardTablePolicy.eventsTable}
    where row_kind = 'release' and status <> 'cancelled'
      and metric_key in (${keys.map(() => '?').join(', ')})
      ${period === undefined ? '' : 'and substr(period_key, 1, 7) = ?'}`).all(
    ...keys, ...(period === undefined ? [] : [period])) as unknown as ReadonlyArray<{
      country_code: string; metric_key: string; period_key: string; first_scheduled_date: string
      values_json: string; status: string
    }>
  const byMetric = new Map<string, typeof rows[number][]>()
  for (const row of rows) {
    if (fredSeriesFor(row.metric_key) === undefined) { skips['no-series'] = (skips['no-series'] ?? 0) + 1; continue }
    const bucket = byMetric.get(row.metric_key)
    if (bucket === undefined) byMetric.set(row.metric_key, [row])
    else bucket.push(row)
  }
  let scanned = 0
  let filled = 0
  let refreshed = 0
  let unchanged = 0
  for (const [metricKey, bucket] of byMetric) {
    let series: ReadonlyMap<string, string>
    try {
      series = await input.readSeries(metricKey)
    } catch (error) {
      skips['read-failed'] = (skips['read-failed'] ?? 0) + bucket.length
      input.onError?.(`官方序列读取失败：${(error as Error)?.message ?? 'unknown'}`)
      if (input.stopAfterReadFailure === true) break
      continue
    }
    for (const row of bucket) {
      scanned += 1
      const officialValue = series.get(row.period_key.slice(0, 7))
      if (officialValue === undefined) { skips['no-observation'] = (skips['no-observation'] ?? 0) + 1; continue }
      const stored = (() => {
        try { return (JSON.parse(row.values_json) as { actual?: unknown }).actual } catch { return undefined }
      })()
      const hadValue = typeof stored === 'string' && stored.trim() !== ''
      if (hadValue && stored === officialValue) { unchanged += 1; continue }
      // 落地那一期及以后：已有的值以官方为准，不拿序列回刷（见 `landedPeriod`）。
      if (hadValue && input.landedPeriod !== undefined && row.period_key.slice(0, 7) >= input.landedPeriod.slice(0, 7)) {
        unchanged += 1
        continue
      }
      writeOfficialSeriesValue(database, {
        countryCode: row.country_code, metricKey: row.metric_key, periodKey: row.period_key,
        firstScheduledDate: row.first_scheduled_date
      }, officialValue, input.nowMs)
      if (hadValue) refreshed += 1
      else filled += 1
    }
  }
  return { scanned, filled, refreshed, unchanged, skipped: skips }
}

/** 启动入口：带迁移标记，只跑一次；失败不留半标记（与回放同一套语义）。 */
export type NumericAdmissionRepairReport = Readonly<{ repaired: number; skipped: number }>

/**
 * **数值列补齐**：行上有展示串、数值列却停在 `missing` / `unparsed` / NULL。
 *
 * 为什么要单独一趟：写入端补上数值列之后，**已经写进去的行不会再被写一次**（回刷只在值变了时写），
 * 所以「有值但不可比」的旧行会一直留着——0.29252 就是这一形态（宏观事件分析师 2026-11-27 量到）。
 *
 * 三条边界：
 * 1. **只动 `numeric_json` 这一格**：`values_json` 一个字节不改，`observed_at` / 来源也不动
 *    （这不是一次数据变更，只是把已有展示串记成数）；也因此不走 `upsertCalendarStandardRow`，
 *    那条路会重写值、推进观测时刻。
 * 2. **解不出就保持原状**：`--` 这类占位继续是 `unparsed`，计数上报，绝不写 0。
 * 3. **幂等**：已经 `available` 的行不在候选里，第二趟 `repaired: 0`。
 */
export function repairNumericAdmission(database: DatabaseSync): NumericAdmissionRepairReport {
  const rows = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date, values_json
    from ${calendarStandardTablePolicy.eventsTable}
    where row_kind = 'release'
      and (numeric_json is null or (json_valid(numeric_json) and json_extract(numeric_json, '$.state') <> 'available'))
      and json_valid(values_json)
      and json_extract(values_json, '$.actual') is not null
      and trim(cast(json_extract(values_json, '$.actual') as text)) <> ''`).all() as unknown as ReadonlyArray<{
    country_code: string; metric_key: string; period_key: string; first_scheduled_date: string; values_json: string
  }>
  if (rows.length === 0) return { repaired: 0, skipped: 0 }
  const update = database.prepare(`update ${calendarStandardTablePolicy.eventsTable} set numeric_json = ?
    where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?`)
  let repaired = 0
  let skipped = 0
  for (const row of rows) {
    const display = (() => {
      try {
        const value = (JSON.parse(row.values_json) as { actual?: unknown }).actual
        return typeof value === 'string' ? value : undefined
      } catch { return undefined }
    })()
    if (display === undefined) { skipped += 1; continue }
    const hint = calendarNumericUnitHintForMetricKey(row.metric_key)
    const built = calendarNumericJsonFromSourceValues({ actual: { displayValue: display } },
      hint === undefined ? undefined : { unit: hint })
    if (built.state !== 'available') { skipped += 1; continue }
    update.run(built.json, row.country_code, row.metric_key, row.period_key, row.first_scheduled_date)
    repaired += 1
  }
  return { repaired, skipped }
}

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
      // **数值列补齐在缺口判断之前**：那是另一笔欠账（行上有值、数值列没准入），
      // 没有待补值的行时它照样该跑，否则旧行永远补不上（2026-11-27 宏观事件分析师报的形态）。
      const numeric = repairNumericAdmission(database)
      if (numeric.repaired > 0 || numeric.skipped > 0) {
        console.warn(`[macro-calendar] 数值列补齐：补上 ${numeric.repaired} 行、保持原样 ${numeric.skipped} 行`)
      }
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
