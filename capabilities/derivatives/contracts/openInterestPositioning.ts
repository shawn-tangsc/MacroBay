import { bucketsInSpan, openInterestBucketPolicy } from './openInterestHistory'

/**
 * Turns notional open interest and the funding rate into one of six named states.
 *
 * The panel and the frozen analysis snapshot both read this function, so a conclusion that
 * says 「去杠杆」 and the label a reader sees on the card cannot disagree. It is a
 * deliberately dumb threshold read, not a causal judgement: the prompt tells the model to
 * quote the two numbers beside the state, never the state alone.
 *
 * Order matters. The first rule that matches wins, and `mixed` exists so that a market which
 * moves in a direction this table does not describe gets no label at all rather than a
 * plausible-sounding wrong one.
 */
export type PositioningState =
  | 'deleveraging'
  | 'short-crowded'
  | 'long-crowded'
  | 'refilling'
  | 'neutral'
  | 'mixed'

export const positioningStateIds = Object.freeze([
  'deleveraging',
  'short-crowded',
  'long-crowded',
  'refilling',
  'neutral',
  'mixed'
] as const satisfies readonly PositioningState[])

export const positioningPolicy = Object.freeze({
  /** A day-over-day move smaller than this is ordinary turnover, not a position change. */
  notionalChange24hSignificantPct: 5,
  /**
   * Binance's default interest rate is 0.03%/day, so a funding rate near +0.01%/8h is the
   * *neutral* level, not zero. These two bounds are expressed as funding percentages.
   */
  fundingNegativePct: 0,
  fundingCrowdedPct: 0.03,
  /**
   * 费率中性区边界 = **拥挤档的一半**（派生，不另写 0.015 字面量）。
   * 驾驶舱费率表的量程也从 `fundingCrowdedPct` 取：量程与分档同源，不许界面各写一份。
   * 数字归指标口径（架构师签），措辞（紧/中/松）归产品。
   */
  fundingNeutralBandPct: 0.03 / 2
})

export type PositioningInput = Readonly<{
  /** 24-hour change of notional open interest, in percent. */
  notionalChange24hPct?: number
  /** The latest 8-hour funding rate, in percent. */
  fundingNowPct?: number
  /** The funding rate three 8-hour points ago (about 24 hours), in percent. */
  fundingAgoPct?: number
}>

/**
 * `undefined` means "not enough data to say", which is different from `neutral`: a panel
 * must be able to print nothing rather than claim the market is quiet.
 */
export function resolvePositioningState(input: PositioningInput): PositioningState | undefined {
  const change = finite(input.notionalChange24hPct)
  const now = finite(input.fundingNowPct)
  const before = finite(input.fundingAgoPct)
  if (change === undefined || now === undefined || before === undefined) return undefined

  const { notionalChange24hSignificantPct, fundingNegativePct, fundingCrowdedPct } = positioningPolicy
  if (change <= -notionalChange24hSignificantPct && now < before) return 'deleveraging'
  if (change >= notionalChange24hSignificantPct && now < fundingNegativePct) return 'short-crowded'
  if (change >= notionalChange24hSignificantPct && now > fundingCrowdedPct) return 'long-crowded'
  if (change >= notionalChange24hSignificantPct) return 'refilling'
  if (Math.abs(change) < notionalChange24hSignificantPct) return 'neutral'
  return 'mixed'
}

/**
 * One closed 15-minute bucket, as far as the liquidation read needs it.
 *
 * `volumeBase` and `closePrice` are nullable because the K-line endpoint can fail while the
 * open-interest endpoint succeeds; a null is a known gap, not a zero.
 */
export type PositioningBar = Readonly<{
  observedAt: string
  notionalUsd: number
  volumeBase: number | null
  closePrice: number | null
}>

/** 哪一边被清掉：多头（价格跌）或空头（价格涨）。方向是规则自身的属性，不是信号字段。 */
export type LiquidationDirection = 'long' | 'short'

export type LiquidationHint = Readonly<{
  observedAt: string
  asset: 'btc' | 'eth'
  /** 产出这条命中的规则方向：两条规则各判各的，快照不互相复用。 */
  direction: LiquidationDirection
  /** Negative percent change of notional open interest across this one bucket. */
  dropPct: number
  /** Volume of this bucket divided by the mean of the previous `lookbackBars`. */
  volumeMultiple: number
  /**
   * The open interest this bucket closed at.
   *
   * Carried so the mark can be pinned to its own point: the 7-day view plots one bucket per
   * hour, and a dip that recovered inside that hour would otherwise leave a mark floating
   * beside a flat line with nothing to explain it.
   */
  notionalUsd: number
  /**
   * The price this bucket closed at.
   *
   * Carried for the same reason as the notional: a recorded hit has to show what the reader saw
   * at the time. Recomputing it later would rewrite history every time a threshold moved, so the
   * number travels with the judgement instead (2026-11-07, r29).
   *
   * Optional on purpose: reads built before this field existed do not carry it, and a missing
   * price must stay missing instead of being stood in for by today's number.
   */
  closePrice?: number
  /**
   * 这一格的带符号价格变化（负=跌、正=涨）。
   *
   * 随判定一起记：详情要能说「当时跌了 1.2%」，而回头再看价格只会得到今天的答案。
   * 两条反向规则各自记自己的符号，不复用对方的快照。
   */
  pricePct?: number
}>

export type LiquidationHintsResult = Readonly<{
  state: 'available' | 'unavailable'
  /**
   * 判定出来的**全部**命中：`bars` 里有多少就是多少（用户 2026-11-29「这个区间里面，有多少
   * 显示多少」）。带不带得走是载荷预算的事，不在这里再砍一刀——砍在这里，下游连总数都看不到。
   */
  hints: readonly LiquidationHint[]
}>

/**
 * The volume baseline is a **duration**, not a count of bars: "the previous day's average
 * volume" must stay a day when the bucket gets finer. The bar count is derived from the bucket
 * width above, so `96` at fifteen minutes and `288` at five are the same 24 hours.
 */
const LIQUIDATION_LOOKBACK_MS = 24 * 3_600_000

export const liquidationHintPolicy = Object.freeze({
  dropPct: -1.5,
  strongDropPct: -2.5,
  priceDropPct: -0.8,
  /** 空头爆仓的价格条件是镜像：涨幅达到同一个门槛。两条规则同门槛，不另设。 */
  priceRisePct: 0.8,
  volumeMultiple: 2,
  lookbackMs: LIQUIDATION_LOOKBACK_MS,
  lookbackBars: bucketsInSpan(LIQUIDATION_LOOKBACK_MS, openInterestBucketPolicy.signalBucketMs),
  /**
   * Below this share of closed buckets carrying volume, the whole window reports
   * `unavailable`. An unclosed newest bucket is normal and never counts against it.
   */
  minimumVolumeCoverage: 0.9
})

/**
 * Marks the buckets that *look* like a liquidation: open interest fell fast, price fell with
 * it, and volume expanded. Three conditions must hold at once.
 *
 * This is an inference, not exchange data. Quarterly rolls, large position moves between
 * venues and post-maintenance catch-up volume all satisfy it, which is why the panel labels
 * every mark 「非交易所强平数据」 and why none of these reach the analysis snapshot.
 *
 * `bars` must be ascending and must already exclude the bucket that is still forming.
 */
export function detectLiquidationHints(input: Readonly<{
  asset: 'btc' | 'eth'
  bars: readonly PositioningBar[]
  /**
   * 判哪一边：`long` 要价格跌（多头被清），`short` 要价格涨（空头被清）。必填，不给默认值——
   * 方向写反了，读者会做反动作，这件事不能靠隐式默认蒙对。
   */
  direction: LiquidationDirection
}>): LiquidationHintsResult {
  const { asset, bars } = input
  const policy = liquidationHintPolicy
  if (bars.length === 0) return { state: 'available', hints: [] }

  const usable = bars.filter(bar => bar.volumeBase !== null && bar.closePrice !== null)
  const coverage = usable.length / bars.length
  if (coverage < policy.minimumVolumeCoverage) return { state: 'unavailable', hints: [] }

  const found: LiquidationHint[] = []
  for (let index = policy.lookbackBars; index < bars.length; index += 1) {
    const bar = bars[index]!
    const previous = bars[index - 1]!
    if (bar.volumeBase === null || bar.closePrice === null) continue
    if (previous.closePrice === null) continue

    const window = bars.slice(index - policy.lookbackBars, index).map(entry => entry.volumeBase)
    if (window.some(value => value === null)) continue
    const mean = (window as readonly number[]).reduce((total, value) => total + value, 0) / policy.lookbackBars
    if (!(mean > 0)) continue

    const dropPct = percentChange(previous.notionalUsd, bar.notionalUsd)
    const pricePct = percentChange(previous.closePrice, bar.closePrice)
    const multiple = bar.volumeBase / mean
    const priceMatches = input.direction === 'long' ? pricePct <= policy.priceDropPct : pricePct >= policy.priceRisePct
    if (dropPct <= policy.dropPct && priceMatches && multiple >= policy.volumeMultiple) {
      found.push(Object.freeze({
        observedAt: bar.observedAt,
        asset,
        direction: input.direction,
        dropPct: round(dropPct),
        volumeMultiple: round(multiple),
        notionalUsd: bar.notionalUsd,
        // 判定当时那一格的收盘价与涨跌：随判定一起存，之后不再回头算。
        closePrice: bar.closePrice,
        pricePct: round(pricePct)
      }))
    }
  }

  return { state: 'available', hints: Object.freeze(found) }
}

/** Percent change, guarding the divide-by-zero the store's non-negative check cannot. */
function percentChange(from: number, to: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return Number.POSITIVE_INFINITY
  return ((to - from) / from) * 100
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function finite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
