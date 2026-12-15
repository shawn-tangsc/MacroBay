import type { CapitalConditionsSnapshotResult, EtfProjection } from '../../../contracts/intelligenceQueryContracts'
import type { MacroHistoryAsOfReading, MacroHistoryAsOfSeries } from '../public-query/macroHistoryAsOf'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import type { DailyBriefingFactPacket } from './dailyBriefingFactPacket'
import type { DailyBriefingSourceDeps } from './dailyBriefingSource'
import { DAY_MS, safeSync } from './dailyBriefingSafeRead'

/**
 * 「读数截到统计截止」这一族判定（从 `dailyBriefingSource.ts` 抽出来：那份文件跨过了 500 行，
 * 而这几段是同一个概念——**拿到的读数必须是对截止那一刻说的，否则宁可说清是缺口**）。
 *
 * 三个来源各有一种「伪事实」，这里逐个挡：
 * - 宏观历史（DXY / 黄金）：读者按截止读，投影本身也可能是一个更新的点；
 * - 资金面（稳定币 / ETF）：查询偏向「截止前最近的一条」，可一段过期的切片仍可能带着截止后的核对时刻；
 * - FRED 利率：一天一根收盘，用「日」而不是「时刻」标——只有那一天过完才可见。
 *
 * 三处都**不改写数值**：不合成、不内插、不拿当前值顶。看不见就是看不见（空档），
 * 与「读不到」分开报（各自的原因码在调用方）。
 */

/**
 * The dollar and gold as they stood at the cutoff.
 *
 * The product-wide macro snapshot is a single *current* read: it carries the 21:00 market, so using
 * it for an 08:00 edition either prints the wrong instant or — when its own `asOf` is checked — drops
 * the row to `—` while the conclusion still cites the same series. Both are the masquerade this
 * builder removes. The stored history answers the cutoff itself, so the card, the conclusion and the
 * backfill tool all read one projection at one instant.
 *
 * The projection's own `returns` travel with the level: a window the store cannot answer at the
 * cutoff stays absent, and the row prints a level rather than a change measured over whatever bar
 * happened to be stored. A synthesised dollar keeps its `synthetic` tag, which is what the row label
 * reads.
 */
export function buildMacroMarketAsOf(
  deps: DailyBriefingSourceDeps,
  cutoff: string
): DailyBriefingFactPacket['market']['macroMarket'] {
  const dxy = macroReadingAsOf(deps, 'dxy', cutoff)
  const gold = macroReadingAsOf(deps, 'gold', cutoff)
  const readings = [dxy, gold]
    .filter((reading): reading is MacroHistoryAsOfReading => reading !== undefined)
    .map((reading) => Object.freeze({
      seriesId: reading.seriesId,
      level: reading.value,
      atMs: Date.parse(reading.observedAt),
      returns: Object.freeze({ ...(reading.returns ?? {}) }),
      ...(reading.synthetic ? { synthetic: true as const } : {})
    }))
  if (readings.length === 0) return undefined
  return Object.freeze({
    state: 'available' as const,
    asOf: cutoff,
    readings: Object.freeze(readings),
    caveats: Object.freeze(readings.some((reading) => 'synthetic' in reading)
      ? ['synthetic-dollar-index' as const]
      : [])
  })
}

function macroReadingAsOf(
  deps: DailyBriefingSourceDeps,
  series: Extract<MacroHistoryAsOfSeries, 'dxy' | 'gold'>,
  cutoff: string
): MacroHistoryAsOfReading | undefined {
  const reading = safeSync(() => deps.publicQuery.queryMacroHistoryAsOf({ series, asOf: cutoff }), undefined)
  if (!reading || reading.state !== 'available') return undefined
  // The reader already refuses a point after the instant; repeating the gate here means a miswired
  // or future-dated projection can never become a card value.
  if (reading.asOf !== cutoff) return undefined
  if (!Number.isFinite(reading.value) || !Number.isFinite(Date.parse(reading.observedAt))) return undefined
  return reading.observedAt <= cutoff ? reading : undefined
}

/**
 * The packet's last as-of gate for the capital rows.
 *
 * The capital query prefers stored history at or before the instant and fails closed otherwise, but
 * a stale slice of the packet must never carry a snapshot verified after the cutoff: that is the
 * current state, not the cutoff's fact. A late core snapshot becomes a stated empty reading (the
 * row prints a gap), and a late ETF window becomes `unavailable` rather than a card that disagrees
 * with the conclusion.
 */
export function capitalAsOf(result: CapitalConditionsSnapshotResult, cutoff: string): CapitalConditionsSnapshotResult {
  if (result.state !== 'available') return result
  const core = result.coreStablecoins
  const etf = etfAtOrBefore(result.etf, cutoff)
  if (core.observedAt > cutoff || core.verifiedAt > cutoff) {
    // 稳定币那半越界只降这一半：ETF 的窗口是另一份数据，跟着一起丢就是又一次连坐
    // （2026-12-13 用户：一行失败不许把别的行打成没有）。
    return Object.freeze({ state: 'empty' as const, asOf: cutoff, etf })
  }
  return etf === result.etf ? result : Object.freeze({ ...result, etf })
}

/** ETF 窗口自己也要过截止线：有 cutoff 之后才被观测到的行，就不是那一刻已知的事实。 */
function etfAtOrBefore(etf: EtfProjection, cutoff: string): EtfProjection {
  if (etf.state !== 'available') return etf
  const late = etf.verifiedAt > cutoff ||
    [...etf.btc.rows, ...etf.eth.rows].some((row) => row.observedAt > cutoff)
  return late ? Object.freeze({ state: 'unavailable' as const }) : etf
}

/**
 * FRED publishes one close per trading day, stamped with that day rather than an instant, so the
 * snapshot's own `asOf` (the read time) cannot decide visibility. A daily close for day D is the
 * close of D: it is known once D has ended in UTC, and never before.
 *
 * Generating a 08:00 edition at 21:00 therefore keeps D-1's close and drops D's, instead of either
 * dropping the whole block (which loses a figure that really was known) or publishing the current
 * snapshot as if it had been read at 08:00 (which is the masquerade this guards against). A block
 * with no visible close stays `empty`, not "available with old numbers".
 */
export function ratesAsOf(
  snapshot: NonNullable<ReturnType<MarketIntelligencePublicQueryService['queryMacroRatesSnapshot']>> | undefined,
  cutoff: string
): NonNullable<ReturnType<MarketIntelligencePublicQueryService['queryMacroRatesSnapshot']>> | undefined {
  if (!snapshot || snapshot.state === 'unavailable') return snapshot
  const cutoffMs = Date.parse(cutoff)
  if (!Number.isFinite(cutoffMs)) return undefined
  const readings = snapshot.readings.filter((reading) => {
    const dayEndMs = Date.parse(`${reading.period}T00:00:00.000Z`) + DAY_MS
    return Number.isFinite(dayEndMs) && dayEndMs <= cutoffMs
  })
  return Object.freeze({
    ...snapshot,
    asOf: cutoff,
    state: readings.length > 0 ? 'available' as const : 'empty' as const,
    readings: Object.freeze(readings)
  })
}