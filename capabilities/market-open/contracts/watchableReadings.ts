/**
 * 酉鸡 · 可监听读数注册表（技术契约 §2.3，闭集）。
 *
 * 每行：`{ capability, metric, subject, reader, confirmation: 'period-close', period }`。
 * `reader` 是读取实现 id（`jobs/watchableReadingReaders.ts` 一处实现）；`period` 是该读数自身更新周期，
 * `reader` 只返回该周期已确认的值（未收线 / 未结算不返回，不用瞬时值顶）。
 * 只有本次冻结快照里带到的读数才会列给模型（用 `watchableReadingsOfSnapshotFacts` 过滤）。
 */
export type WatchableReadingsCapability = 'derivatives' | 'funds-ledger' | 'sentiment' | 'macro-research'

export type WatchableReadingConfirmation = 'period-close'

export type WatchableReadingPeriod = '8h' | '1h' | '1d'

export type WatchableReadingUnit = 'percent' | 'usd' | 'points' | 'vol-points' | 'percentage-points'

export type WatchableReadingLabel = Readonly<{ 'zh-CN': string; 'en-US': string }>

export type WatchableReadingEntry = Readonly<{
  capability: WatchableReadingsCapability
  metric: string
  subject: string
  /** 读取实现 id（见 jobs/watchableReadingReaders.ts）；不是数据来源 id。 */
  reader: string
  confirmation: WatchableReadingConfirmation
  period: WatchableReadingPeriod
  /** 该读数的既有单位（读侧渲染数值用：不得裸数、不得拼内部单位枚举）。 */
  unit: WatchableReadingUnit
  /** 读者面读数名（含主体/口径；不带内部 capability/metric/subject 键）。 */
  label: WatchableReadingLabel
}>

const entry = (
  capability: WatchableReadingsCapability,
  metric: string,
  subject: string,
  reader: string,
  period: WatchableReadingPeriod,
  unit: WatchableReadingUnit,
  labelZh: string,
  labelEn: string
): WatchableReadingEntry => Object.freeze({
  capability, metric, subject, reader, confirmation: 'period-close' as const, period, unit,
  label: Object.freeze({ 'zh-CN': labelZh, 'en-US': labelEn })
})

export const watchableReadings: readonly WatchableReadingEntry[] = Object.freeze([
  entry('derivatives', 'funding-rate-percent', 'BTC', 'derivatives.funding-rate-percent', '8h', 'percent', 'BTC 资金费率', 'BTC funding rate'),
  entry('derivatives', 'funding-rate-percent', 'ETH', 'derivatives.funding-rate-percent', '8h', 'percent', 'ETH 资金费率', 'ETH funding rate'),
  entry('derivatives', 'open-interest-notional-usd', 'BTC', 'derivatives.open-interest-notional-usd', '1h', 'usd', 'BTC 永续未平仓名义额', 'BTC perpetual open interest (notional)'),
  entry('derivatives', 'open-interest-notional-usd', 'ETH', 'derivatives.open-interest-notional-usd', '1h', 'usd', 'ETH 永续未平仓名义额', 'ETH perpetual open interest (notional)'),
  entry('funds-ledger', 'etf-net-flow-usd', 'BTC', 'funds-ledger.etf-net-flow-usd', '1d', 'usd', 'BTC 现货 ETF 净流入', 'BTC spot ETF net flow'),
  entry('funds-ledger', 'etf-net-flow-usd', 'ETH', 'funds-ledger.etf-net-flow-usd', '1d', 'usd', 'ETH 现货 ETF 净流入', 'ETH spot ETF net flow'),
  entry('funds-ledger', 'current-usd', 'stablecoins', 'funds-ledger.current-usd', '1d', 'usd', '稳定币总供给', 'Stablecoin total supply'),
  entry('sentiment', 'fear-greed-index', 'market', 'sentiment.fear-greed-index', '1d', 'points', '恐惧与贪婪指数', 'Fear & Greed Index'),
  entry('sentiment', 'option-skew-risk-reversal-points', 'market', 'sentiment.option-skew-risk-reversal-points', '1d', 'vol-points', 'BTC 期权偏斜（25Δ，30 天）', 'BTC option skew (25Δ, 30d)'),
  entry('macro-research', 'us-10y-yield', 'us-treasury', 'macro-research.rates', '1d', 'percent', '10 年期美债收益率', '10-year Treasury yield'),
  entry('macro-research', 'us-10y-real-yield', 'us-treasury', 'macro-research.rates', '1d', 'percent', '10 年期美债实际利率', '10-year real Treasury yield'),
  entry('macro-research', 'us-2y-yield', 'us-treasury', 'macro-research.rates', '1d', 'percent', '2 年期美债收益率', '2-year Treasury yield'),
  entry('macro-research', 'us-10y-breakeven-inflation', 'us-treasury', 'macro-research.rates', '1d', 'percent', '10 年期美债盈亏平衡通胀', '10-year breakeven inflation'),
  entry('macro-research', 'us-10y-2y-term-spread', 'us-treasury', 'macro-research.rates', '1d', 'percentage-points', '10 年期与 2 年期美债利差', '10Y–2Y Treasury spread')
])

export function watchableReadingKeyOf(entry: Pick<WatchableReadingEntry, 'capability' | 'metric' | 'subject'>): string {
  return `${entry.capability}:${entry.metric}:${entry.subject}`
}

export function watchableReadingEntryOf(
  capability: string,
  metric: string,
  subject: string
): WatchableReadingEntry | undefined {
  return watchableReadings.find((row) => row.capability === capability && row.metric === metric && row.subject === subject)
}

const CALENDAR_METRICS = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])

/** 快照 fact 所属能力（与 dailyStrategyValidate 的读数键换算同一口径）。 */
function capabilityOfFact(fact: Readonly<{ domain: string; metric: string }>): string | undefined {
  switch (fact.domain) {
    case 'cross-asset': return 'market-watch'
    case 'capital': return 'funds-ledger'
    case 'sentiment': return 'sentiment'
    case 'funding': return 'derivatives'
    case 'macro': return CALENDAR_METRICS.has(fact.metric) ? 'event-watch' : 'macro-research'
    default: return undefined
  }
}

/** 本次冻结快照里带到的可监听读数（只有这些才进 prompt 的可选集合）。 */
export function watchableReadingsOfSnapshotFacts(
  facts: readonly Readonly<{ domain: string; metric: string; subject: string }>[]
): readonly WatchableReadingEntry[] {
  const present = new Set<string>()
  for (const fact of facts) {
    const capability = capabilityOfFact(fact)
    if (capability !== undefined) present.add(`${capability}:${fact.metric}:${fact.subject}`)
  }
  return watchableReadings.filter((row) => present.has(watchableReadingKeyOf(row)))
}

export function watchableReadingEntryOfRef(
  reading: Readonly<{ capability: string; metric: string; subject: string }>
): WatchableReadingEntry | undefined {
  return watchableReadingEntryOf(reading.capability, reading.metric, reading.subject)
}
