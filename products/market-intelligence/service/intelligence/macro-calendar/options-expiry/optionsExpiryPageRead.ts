import type { DatabaseSync } from 'node:sqlite'

import type { MarketCalendarOptionsExpiry, MarketCalendarOptionsExpiryLeg }
  from '../../../../contracts/macro/marketCalendarQueryContracts'
import {
  readOptionsExpiryDayRows, readOptionsExpiryRoundRows, readOptionsExpiryRounds,
  type OptionsExpiryDayRowRecord
} from './optionsExpiryDaysStore'
import { significanceForRound, type ExpirySignificance } from './optionsExpirySignificance'

/**
 * 把新表（`mi_options_expiry_days` + `mi_options_expiry_rounds`）读成页面上的到期条。
 *
 * 口径（R46 §2–§7）：
 * - **一天一条**：一天里日/周/月各档先按币种求和成两条腿，再相加成当日合计；`series` 给「每档一个数」。
 * - **按天取它自己那一轮**：该天该币种最大 `observed_at` 的行 + 同一 `observed_at` 的 rounds 行。
 *   过去的日子不会因为后面几轮没有它而变成「读不到」。
 * - **占比现算**：`Σcalls / Σoi_total`，`Σoi_total <= 0` 时不出占比（那时是 0/0，不是 0%）。
 * - **四态**：未接入 / 暂时读不到 / 未提供 / 有数；三态判定沿用旧口径，只是数据源换了。
 * - **重要性**：`significanceForRound` 一处判；分母是这一轮的**全链**合计，当月只界定「当月最大」。
 */
export type OptionsExpirySourceState = Readonly<{
  /** 没建过档案默认开（与日历域既有口径一致：没有档案 ≠ 关掉了）。 */
  enabled: boolean
  /** 最近一轮**抓取**失败码（由 `optionsExpirySourceState` 从 `readLastFetchFailureCode` 喂进来）。 */
  lastFailureCode?: string
}>

const SOURCE_PROVIDER_ID = 'deribit-options'

export function readOptionsExpiryPageEntries(
  database: DatabaseSync,
  days: readonly string[],
  source: OptionsExpirySourceState = { enabled: true }
): readonly MarketCalendarOptionsExpiry[] {
  const wanted = [...new Set(days)].filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
  if (wanted.length === 0) return Object.freeze([])
  // 源被关掉：这是「未接入」，不是「暂时读不到」。
  if (!source.enabled) {
    return Object.freeze(wanted.map((day) => Object.freeze({ day, state: 'not-collected' as const })))
  }
  const rows = readOptionsExpiryDayRows(database, wanted)
  if (rows.length === 0) {
    const everCollected = database.prepare('select 1 from mi_options_expiry_days limit 1').get() !== undefined
    return Object.freeze(wanted.map((day) => Object.freeze({
      day,
      state: everCollected ? 'unreadable' as const : 'not-collected' as const
    })))
  }
  const byDay = groupByDay(rows)
  const roundCache = new Map<string, {
    totalNotionalUsd: number | null; complete: boolean
    significance: ReadonlyMap<string, ExpirySignificance>
  } | undefined>()
  return Object.freeze(wanted.map((day) => projectDay(database, day, byDay.get(day), source, roundCache)))
}

/** 一天的读音：该天每币种只留**最新那一轮**的所有档（同一天不混轮）。 */
function groupByDay(rows: readonly OptionsExpiryDayRowRecord[]): ReadonlyMap<string, readonly OptionsExpiryDayRowRecord[]> {
  const latest = new Map<string, string>()
  for (const row of rows) {
    const key = `${row.expiryDate}|${row.currency}`
    const seen = latest.get(key)
    if (seen === undefined || row.observedAt > seen) latest.set(key, row.observedAt)
  }
  const byDay = new Map<string, OptionsExpiryDayRowRecord[]>()
  for (const row of rows) {
    if (latest.get(`${row.expiryDate}|${row.currency}`) !== row.observedAt) continue
    const list = byDay.get(row.expiryDate) ?? []
    list.push(row)
    byDay.set(row.expiryDate, list)
  }
  return byDay
}

type Leg = Readonly<{ notionalUsd: number; callShare?: number; putShare?: number }>

/** 一个币种在**这一轮**里的合计：金额 = 各档之和；占比 = Σcalls / Σoi_total（0/0 时不出）。 */
function legOf(rows: readonly OptionsExpiryDayRowRecord[]): Leg | undefined {
  if (rows.length === 0) return undefined
  // 缺一档就是「这一轮没采到」，不是「那档不存在」：整腿不出数。
  if (rows.some((row) => row.state !== 'available' || row.notionalUsd === null)) return undefined
  const notional = rows.reduce((sum, row) => sum + (row.notionalUsd ?? 0), 0)
  const calls = rows.reduce((sum, row) => sum + (row.openInterestCalls ?? 0), 0)
  const totalOi = rows.reduce((sum, row) => sum + (row.openInterestTotal ?? 0), 0)
  if (!Number.isFinite(totalOi) || totalOi <= 0) return Object.freeze({ notionalUsd: notional })
  return Object.freeze({
    notionalUsd: notional,
    callShare: calls / totalOi,
    putShare: 1 - calls / totalOi
  })
}

/** 一档里某个币种的腿：规模 + 那一份 OI 的占比（`Σoi_total <= 0` 时不出占比，不是 0%）。 */
function legOfCurrency(rows: readonly OptionsExpiryDayRowRecord[], currency: string) {
  const ofCurrency = rows.filter((row) => row.currency === currency)
  const notionalUsd = ofCurrency.reduce((sum, row) => sum + (row.notionalUsd ?? 0), 0)
  const calls = ofCurrency.reduce((sum, row) => sum + (row.openInterestCalls ?? 0), 0)
  const totalOi = ofCurrency.reduce((sum, row) => sum + (row.openInterestTotal ?? 0), 0)
  return Object.freeze({
    notionalUsd,
    ...(Number.isFinite(totalOi) && totalOi > 0
      ? { callShare: calls / totalOi, putShare: 1 - calls / totalOi } : {})
  })
}

/** 这一轮的判据：只有「行数对得上 + 分母有值」才算完整，才可能判出 important。 */
function roundVerdict(
  database: DatabaseSync,
  observedAt: string,
  cache: Map<string, { totalNotionalUsd: number | null; complete: boolean; significance: ReadonlyMap<string, ExpirySignificance> } | undefined>
) {
  const cached = cache.get(observedAt)
  if (cached !== undefined || cache.has(observedAt)) return cached
  const round = readOptionsExpiryRounds(database, [observedAt], SOURCE_PROVIDER_ID)[0]
  const roundRows = round === undefined ? [] : readOptionsExpiryRoundRows(database, observedAt, SOURCE_PROVIDER_ID)
  const complete = round !== undefined && roundRows.length === round.scopeRowCount
  const perDay = new Map<string, number | null>()
  for (const row of roundRows) {
    const current = perDay.get(row.expiryDate)
    if (current === null) continue
    if (row.notionalUsd === null || row.state !== 'available') { perDay.set(row.expiryDate, null); continue }
    perDay.set(row.expiryDate, (current ?? 0) + row.notionalUsd)
  }
  const significance = round === undefined
    ? new Map<string, ExpirySignificance>()
    : significanceForRound(
      [...perDay].map(([day, notionalUsd]) => ({ day, notionalUsd })),
      { totalNotionalUsd: round.totalNotionalUsd, complete }
    )
  const verdict = { totalNotionalUsd: round?.totalNotionalUsd ?? null, complete, significance }
  cache.set(observedAt, verdict)
  return verdict
}

function projectDay(
  database: DatabaseSync,
  day: string,
  dayRows: readonly OptionsExpiryDayRowRecord[] | undefined,
  source: OptionsExpirySourceState,
  cache: Map<string, { totalNotionalUsd: number | null; complete: boolean; significance: ReadonlyMap<string, ExpirySignificance> } | undefined>
): MarketCalendarOptionsExpiry {
  if (dayRows === undefined || dayRows.length === 0) {
    // 有行但这一天没有 → 「暂时读不到」；整表为空走的是另一条分支。
    return Object.freeze({ day, state: 'unreadable' as const })
  }
  // 本轮 = 该天两腿里最晚的 `observed_at`；早一轮的腿一律丢掉（不混轮、不互相背书）。
  const snapshotAt = dayRows.reduce((latest, row) => row.observedAt > latest ? row.observedAt : latest, dayRows[0]!.observedAt)
  const inRound = dayRows.filter((row) => row.observedAt === snapshotAt)
  const btcLeg = legOf(inRound.filter((row) => row.currency === 'BTC'))
  const ethLeg = legOf(inRound.filter((row) => row.currency === 'ETH'))
  const series = seriesOf(inRound)
  const verdict = roundVerdict(database, snapshotAt, cache)
  const significance = verdict?.significance.get(day)
  const significanceField = significance === undefined ? {} : { significance }
  // 源这一轮抓取失败：**尚未过去的**到期日按「暂时读不到」出；已经过去的照它自己那一轮出数。
  if (source.lastFailureCode !== undefined && inRound.some((row) => row.expiryAt > new Date().toISOString())) {
    return Object.freeze({ day, state: 'unreadable' as const, snapshotAt, ...significanceField })
  }
  if (btcLeg !== undefined && ethLeg !== undefined) {
    return Object.freeze({
      day, state: 'available' as const, snapshotAt, btc: btcLeg, eth: ethLeg,
      totalNotionalUsd: btcLeg.notionalUsd + ethLeg.notionalUsd,
      ...series,
      ...significanceField
    })
  }
  const missingPrice = inRound.some((row) => row.state !== 'available')
  return Object.freeze({
    day, state: missingPrice ? 'missing-underlying-price' as const : 'unreadable' as const,
    snapshotAt,
    ...(btcLeg === undefined ? {} : { btc: btcLeg }),
    ...(ethLeg === undefined ? {} : { eth: ethLeg }),
    ...series,
    ...significanceField
  })
}

/**
 * `series`：**每档一个数**——两币合并的那个数（详情三档小表）加 BTC / ETH 各自拆开的腿
 * （点开某一档时读者要看的就是这两条）。一档里只要有一条腿缺数，这一档就不出任何金额
 * （`missing-underlying-price`），绝不拿另一条腿顶。
 */
function seriesOf(rows: readonly OptionsExpiryDayRowRecord[]): { series?: readonly Readonly<{
  period: string; scheduledAt: string; state: 'available' | 'missing-underlying-price'
  notionalUsd?: number; callShare?: number; putShare?: number
  btc?: MarketCalendarOptionsExpiryLeg; eth?: MarketCalendarOptionsExpiryLeg
}>[] } {
  const periods = [...new Set(rows.map((row) => row.settlementPeriod))]
  if (periods.length === 0) return {}
  const series = periods.map((period) => {
    const ofPeriod = rows.filter((row) => row.settlementPeriod === period)
    const currencies = new Set(ofPeriod.map((row) => row.currency))
    const complete = currencies.has('BTC') && currencies.has('ETH')
      && ofPeriod.every((row) => row.state === 'available' && row.notionalUsd !== null)
    const scheduledAt = ofPeriod.reduce((earliest, row) => row.expiryAt < earliest ? row.expiryAt : earliest, ofPeriod[0]!.expiryAt)
    if (!complete) return Object.freeze({ period, scheduledAt, state: 'missing-underlying-price' as const })
    const notional = ofPeriod.reduce((sum, row) => sum + (row.notionalUsd ?? 0), 0)
    const calls = ofPeriod.reduce((sum, row) => sum + (row.openInterestCalls ?? 0), 0)
    const totalOi = ofPeriod.reduce((sum, row) => sum + (row.openInterestTotal ?? 0), 0)
    return Object.freeze({
      period, scheduledAt, state: 'available' as const, notionalUsd: notional,
      ...(Number.isFinite(totalOi) && totalOi > 0
        ? { callShare: calls / totalOi, putShare: 1 - calls / totalOi } : {}),
      // **这一档按币种拆开**（详情点开某一档要看 BTC / ETH 各自的数与占比，不是两币相加）。
      // 分摊口径与日级同形，占比同样是 Σcalls / Σoi_total 现算。
      btc: legOfCurrency(ofPeriod, 'BTC'),
      eth: legOfCurrency(ofPeriod, 'ETH')
    })
  })
  return { series: Object.freeze(series.sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt))) }
}
