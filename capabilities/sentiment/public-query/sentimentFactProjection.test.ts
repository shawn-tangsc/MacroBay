import { expect, it } from 'vitest'

import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import type { AgentFact, AnalysisDomain } from '@capabilities/briefing/browser'
import { fact, observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import {
  resolveFearGreedSnapshotBucket,
  type DvolCardSection,
  type FearGreedCardSection,
  type FearGreedSnapshotResult,
  type OptionSkewCardSection,
  type VixCardSection
} from '../contracts'
import type { SentimentOptionsCardResult } from '../contracts'
import { projectSentiment, projectSentimentVolatility, readSentimentLegs } from './sentimentFactProjection'

const AS_OF = '2026-11-28T06:00:00.000Z'
const DAY = '2026-11-27'
const dayInstant = (day: string) => `${day}T00:00:00.000Z`

const greed = (overrides: Partial<Extract<FearGreedSnapshotResult, { state: 'available' }>> = {}): FearGreedSnapshotResult => ({
  state: 'available', asOf: AS_OF, score: 29, bucket: 'fear', observedAt: dayInstant(DAY), ...overrides
})

const skew = (overrides: Partial<Extract<OptionSkewCardSection, { state: 'available' }>> = {}): OptionSkewCardSection => ({
  state: 'available',
  latest: { riskReversal: 105, observedAt: dayInstant(DAY), tenorDays: 30, putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26'] },
  direction: { kind: 'flat' },
  observedAt: dayInstant(DAY), latestDay: DAY, daysAgo: 0, stale: false, seriesStart: '2026-10-29',
  points: [
    { day: DAY, observedAt: dayInstant(DAY), riskReversal: 105 },
    { day: '2026-11-26', observedAt: dayInstant('2026-11-26'), riskReversal: 102 },
    { day: '2026-11-25', observedAt: dayInstant('2026-11-25'), riskReversal: 101 },
    { day: '2026-11-24', observedAt: dayInstant('2026-11-24'), riskReversal: 100 },
    { day: '2026-11-23', observedAt: dayInstant('2026-11-23'), riskReversal: 97 }
  ],
  ...overrides
})

/**
 * 指数那一半（含日序列）：`scores` 最新在前，档位由 `resolveFearGreedSnapshotBucket` 算，
 * 不在这里手写第二份边界——用例只负责造分数。
 */
function indexSeries(
  scores: readonly number[],
  options: Readonly<{ startDay?: string; percentile?: { value: number; basisDays: number; from: string; to: string } }> = {}
): FearGreedCardSection {
  const start = Date.parse(`${options.startDay ?? DAY}T00:00:00.000Z`)
  const points = scores.map((score, index) => {
    const day = new Date(start - index * 86_400_000).toISOString().slice(0, 10)
    return { day, observedAt: dayInstant(day), score, bucket: resolveFearGreedSnapshotBucket(score)! }
  })
  return {
    state: 'available', score: scores[0]!, bucket: resolveFearGreedSnapshotBucket(scores[0]!)!,
    observedAt: points[0]!.observedAt, latestDay: points[0]!.day, daysAgo: 1, stale: false,
    seriesStart: points[points.length - 1]!.day, points,
    ...(options.percentile === undefined ? {} : { percentile: options.percentile })
  }
}

function project(input: Readonly<{
  index?: FearGreedSnapshotResult
  series?: FearGreedCardSection
  optionSkew?: OptionSkewCardSection
  vix?: VixCardSection
  dvol?: DvolCardSection
}>) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>> = {}
  projectSentiment(input.index, input.series, input.optionSkew, AS_OF, facts, caveats, observations, {
    fact,
    pushDivergenceFacts: () => 0,
    observation,
    caveats: MARKET_ANALYSIS_CONTEXT_CAVEATS
  }, input.vix === undefined && input.dvol === undefined ? undefined : { vix: input.vix, dvol: input.dvol })
  return { facts, caveats, observations }
}

it('projects the latest VIX and DVOL readings without guessing a missing one', () => {
  const vix: VixCardSection = {
    state: 'available', unit: 'index', latestDay: DAY,
    readings: [{ day: DAY, value: 20.5 }, { day: '2026-11-26', value: 22.1 }]
  }
  const dvol: DvolCardSection = {
    state: 'connected',
    btc: { state: 'available', index: 'BTC', value: 50.2, observedAt: '2026-11-27T06:00:00.000Z', day: DAY, unit: 'index', stale: false },
    eth: { state: 'empty' }
  }
  const { facts, observations } = project({ index: greed(), series: indexSeries([29]), optionSkew: skew(), vix, dvol })
  const byMetric = (metric: string) => facts.filter(fact => fact.metric === metric)
  expect(byMetric('vix-index')).toEqual([expect.objectContaining({
    domain: 'sentiment', subject: 'market', value: 20.5, unit: 'index',
    sourceId: 'fred-rates-liquidity', observedAt: '2026-11-27T00:00:00.000Z'
  })])
  expect(byMetric('dvol-index')).toEqual([expect.objectContaining({
    domain: 'sentiment', subject: 'BTC', value: 50.2, unit: 'index',
    sourceId: 'deribit-options', observedAt: '2026-11-27T06:00:00.000Z'
  })])
  expect(byMetric('dvol-index')).toHaveLength(1)
  expect(observations.sentiment?.factCount).toBe(facts.length)
})

it('names an unreadable VIX / DVOL as a caveat, never as a zero', () => {
  const emptyVix: VixCardSection = { state: 'empty' }
  const notConnected: DvolCardSection = { state: 'not-connected' }
  const first = project({ index: greed(), series: indexSeries([29]), optionSkew: skew(), vix: emptyVix, dvol: notConnected })
  expect(first.facts.some(fact => fact.metric === 'vix-index' || fact.metric === 'dvol-index')).toBe(false)
  expect(first.caveats.has('vix-unavailable')).toBe(true)
  expect(first.caveats.has('dvol-not-connected')).toBe(true)

  const unavailableVix: VixCardSection = { state: 'unavailable', failureCode: 'vix-query-unavailable' }
  const noDvol: DvolCardSection = {
    state: 'connected',
    btc: { state: 'empty' },
    eth: { state: 'unavailable', failureCode: 'dvol-query-unavailable' }
  }
  const second = project({ index: greed(), series: indexSeries([29]), optionSkew: skew(), vix: unavailableVix, dvol: noDvol })
  expect(second.caveats.has('vix-unavailable')).toBe(true)
  expect(second.caveats.has('dvol-unavailable')).toBe(true)
})

it('projects both legs of the sentiment domain, each as its own fact', () => {
  // 序列在窗口内换过档（29、28 是 fear，20 是 extreme-fear）：档内天数是 2，没到窗口边界。
  const { facts, caveats, observations } = project({ index: greed(), series: indexSeries([29, 28, 20]), optionSkew: skew() })
  expect(facts.map(fact => fact.metric)).toEqual([
    'fear-greed-index', 'fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points',
    'fear-greed-band-streak-days',
    'option-skew-risk-reversal-points', 'option-skew-coverage-days', 'option-skew-change-5d-points'
  ])
  const latest = facts.find(fact => fact.metric === 'option-skew-risk-reversal-points')
  expect(latest).toMatchObject({
    domain: 'sentiment', subject: 'market', value: 105, unit: 'points',
    sourceId: 'deribit-options',
    // 读数带自己的观察时刻，不是这一跑的 asOf：偏斜是判「昨天收盘时的保费」。
    observedAt: dayInstant(DAY)
  })
  // 五桶端点差：105 − 97 = 8 个波动点。
  expect(facts.find(fact => fact.metric === 'option-skew-change-5d-points')?.value).toBe(8)
  // 夹具只有 5 个非空日桶：覆盖率缺口是**这条用例的预期**，不是噪声。
  expect([...caveats]).toEqual([MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewCoverageShort])
  expect(observations.sentiment).toMatchObject({ queryState: 'available', factCount: 8 })
})

/**
 * 覆盖率是**一条独立事实**（r48 AC-09/AC-15；Chief 2026-11-28 定：不给 `AgentFact` 加字段）：
 * 它告诉模型「这条偏斜读数背后有多少天」，结论里说「6 天」还是「30 天」只能照这条数念。
 */
it('carries the skew coverage as its own fact, and names the short history', () => {
  const { facts, caveats } = project({ index: greed(), optionSkew: skew() })
  // 夹具 5 个非空日桶：覆盖率就是 5，不是「从 11-23 到 11-27 的 5 天跨度」凑出来的别的数。
  const coverage = facts.find(fact => fact.metric === 'option-skew-coverage-days')
  expect(coverage).toMatchObject({ domain: 'sentiment', subject: 'market', value: 5, unit: null, sourceId: 'deribit-options' })
  // 覆盖率事实与读数同源同时刻：它描述的是「这一条读数背后」，不是另一次采集。
  expect(coverage?.observedAt).toBe(dayInstant(DAY))
  // 不足 30 天：必须自己带缺口，否则模型会把 5 天当「历史水位」来说。
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewCoverageShort)).toBe(true)
})

it('says nothing about coverage when the leg uses the full window, and nothing at all without a leg', () => {
  const full = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.parse(`${DAY}T00:00:00.000Z`) - index * 86_400_000).toISOString().slice(0, 10)
    return { day, observedAt: dayInstant(day), riskReversal: 100 + index }
  })
  const complete = project({ index: greed(), optionSkew: skew({ points: full }) })
  expect(complete.facts.find(fact => fact.metric === 'option-skew-coverage-days')?.value).toBe(30)
  expect(complete.caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewCoverageShort)).toBe(false)

  // 没有偏斜数据：这条事实**不出现**——不许写 0 冒充「已覆盖 0 天」。
  for (const optionSkew of [undefined, { state: 'empty' as const }, { state: 'not-connected' as const }]) {
    const missing = project({ index: greed(), optionSkew })
    expect(missing.facts.some(fact => fact.metric === 'option-skew-coverage-days')).toBe(false)
  }
})

it('omits the change fact when fewer than five day buckets exist, and never invents one', () => {
  const short = skew({ points: [
    { day: DAY, observedAt: dayInstant(DAY), riskReversal: 105 },
    { day: '2026-11-26', observedAt: dayInstant('2026-11-26'), riskReversal: 102 }
  ] })
  const { facts } = project({ index: greed(), optionSkew: short })
  // 覆盖率照旧出（它回答「有几天」，两天也是两天）；只有「五日变化」这条不许拿两天冒充五天。
  expect(facts.map(fact => fact.metric)).toEqual(['fear-greed-index', 'option-skew-risk-reversal-points', 'option-skew-coverage-days'])
})

it('names an unreadable skew leg as a gap instead of dropping it silently', () => {
  for (const state of [
    { state: 'unavailable' as const, failureCode: 'option-skew-query-unavailable' as const },
    { state: 'empty' as const },
    { state: 'not-connected' as const }
  ]) {
    const { facts, caveats } = project({ index: greed(), optionSkew: state })
    expect(facts.map(fact => fact.metric)).toEqual(['fear-greed-index'])
    // 指数还在，情绪那一半照样能写；缺的那一路必须写进缺口。
    expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)).toBe(true)
  }
})

it('stays quiet about skew that was never wired, because that is not a failed read', () => {
  const { facts, caveats } = project({ index: greed() })
  expect(facts.map(fact => fact.metric)).toEqual(['fear-greed-index'])
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)).toBe(false)
})

it('keeps a stale skew reading as a fact and says it is stale', () => {
  const { facts, caveats } = project({ index: greed(), optionSkew: skew({ stale: true, daysAgo: 3 }) })
  expect(facts.some(fact => fact.metric === 'option-skew-risk-reversal-points')).toBe(true)
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)).toBe(true)
})

it('keeps the domain usable when the index is unreadable but skew answers', () => {
  const { facts, observations } = project({ index: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }, optionSkew: skew() })
  expect(facts.map(fact => fact.metric)).toEqual(['option-skew-risk-reversal-points', 'option-skew-coverage-days', 'option-skew-change-5d-points'])
  // 只按指数那一条腿判域状态，就会把唯一拿得到的读数报成「不可用」。
  expect(observations.sentiment).toMatchObject({ queryState: 'available', factCount: 3 })
})

it('reports the domain unavailable only when nothing could be read at all', () => {
  const { facts, observations } = project({ index: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }, optionSkew: { state: 'empty' } })
  expect(facts).toEqual([])
  expect(observations.sentiment).toMatchObject({ queryState: 'unavailable', factCount: 0 })
})

/**
 * 指数的「水平与时间结构」（用户 2026-12-07 定的四层读法第 1、2 层）。
 *
 * 四个来源：档位由 `resolveFearGreedSnapshotBucket` 给，变化是 `points[0]-points[1]`，
 * 档内天数是同一档的连续读数，分位复用卡片那条 `computeFearGreedPercentile`。
 */
it('names the band, the previous band, the change and the streak instead of leaving the model to divide 24/49/50/74 itself', () => {
  const { facts } = project({ index: greed({ score: 29 }), series: indexSeries([29, 22, 21, 23, 24]), optionSkew: skew() })
  expect(facts.find(fact => fact.metric === 'fear-greed-band')).toMatchObject({ value: 'fear', unit: null, domain: 'sentiment', subject: 'market' })
  // 29 是 fear（≤49），22 是 extreme-fear（≤24）：昨天已经在极恐档了。
  expect(facts.find(fact => fact.metric === 'fear-greed-previous-band')?.value).toBe('extreme-fear')
  // 29 − 22 = 7 点，整点，不是按档位算出来的别的数。
  // 单位是 `points`（带符号）：用 `score` 只在下行时看得见负号。
  expect(facts.find(fact => fact.metric === 'fear-greed-change-points')).toMatchObject({ value: 7, unit: 'points' })
  // 今天才从极恐回到恐惧档：换档当天归 1，不是「一进这一档就算第 0 天」。
  expect(facts.find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(1)
})

it('counts the streak back to the day the band changed, and to 1 on a change day', () => {
  // 今天 29 是 fear、昨天 20 是 extreme-fear：换档当天归 1，不是 2。
  const changed = factsOf([29, 20, 20])
  expect(changed.find(fact => fact.metric === 'fear-greed-band')?.value).toBe('fear')
  expect(changed.find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(1)

  // 两个读数都在 fear（29、28），再往前 20 换档：档内连续 2 个读数。
  expect(factsOf([29, 28, 20]).find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(2)

  // 连续三个读数都在 extreme-fear：第 3 天。
  expect(factsOf([15, 12, 11]).find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(3)
})

it('reads the percentile the card already computed, on the real shape where points only cover the 30-day window', () => {
  // 产线上的形状就是这一条：`points` 只有 30 天（卡片按窗口过滤过），分位由卡片用**全序列**算好、
  // 作为 section 的 `percentile` 一起回来。快照照它念，不重算——重算必然因基数不足恒不出。
  const thirty = Array.from({ length: 30 }, (_, index) => (index === 0 ? 29 : 20 + index))
  const withPercentile = project({
    index: greed({ score: 29 }),
    series: indexSeries(thirty, { percentile: { value: 87, basisDays: 344, from: '2025-12-01', to: DAY } }),
    optionSkew: skew()
  }).facts
  expect(withPercentile.find(fact => fact.metric === 'fear-greed-percentile')).toMatchObject({ value: 87, unit: 'percent' })
  expect(withPercentile.find(fact => fact.metric === 'fear-greed-percentile-basis-days')?.value).toBe(344)
})

it('carries no percentile at all when the card could not compute one — and never a zero', () => {
  // 卡片没给（基数不足）：两条都不出。给 0 会被读成「排在最底部」，那是另一句话。
  const short = factsOf([29, 22, 21])
  expect(short.some(fact => fact.metric === 'fear-greed-percentile')).toBe(false)
  expect(short.some(fact => fact.metric === 'fear-greed-percentile-basis-days')).toBe(false)
  // 30 天窗口但卡片也没算出来分位：同样一条都不出。
  const thirty = Array.from({ length: 30 }, (_, index) => 20 + index)
  const noPercentile = project({ index: greed({ score: 20 }), series: indexSeries(thirty), optionSkew: skew() }).facts
  expect(noPercentile.some(fact => fact.metric === 'fear-greed-percentile')).toBe(false)
})

it('says "at least N days" when the streak reaches the edge of the window it can see', () => {
  // 同档 31 天，但拿到的窗口只有 30 天：说「就是 30 天」是把「拿不到」写成「确实没有」。
  const capped = project({
    index: greed({ score: 15 }),
    series: indexSeries(Array.from({ length: 30 }, () => 15), { startDay: DAY }),
    optionSkew: skew()
  })
  expect(capped.facts.find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(30)
  expect(capped.caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.fearGreedBandStreakWindowCapped)).toBe(true)

  // 档在窗口内换过：没到边界，不加这条缺口（正是「刚好第 29 天」与「至少 29 天」的分界）。
  const notCapped = factsOfCaveats([15, 15, 15, 29])
  expect(notCapped.facts.find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(3)
  expect(notCapped.caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.fearGreedBandStreakWindowCapped)).toBe(false)
})

it('says the band is missing instead of guessing it when only the score came back', () => {
  // 序列读不到：分数还在（index 那条照出），档位与变化一条都不许编，缺口必须点名。
  const { facts, caveats } = project({ index: greed(), optionSkew: skew() })
  expect(facts.find(fact => fact.metric === 'fear-greed-index')?.value).toBe(29)
  for (const metric of ['fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points', 'fear-greed-band-streak-days']) {
    expect(facts.some(fact => fact.metric === metric), metric).toBe(false)
  }
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.fearGreedSeriesUnavailable)).toBe(true)
})

it('handles a series with only one point: a band today, no change, no percentile', () => {
  // 只有今天一个读数：档位与「第 1 天」说得出，变化与上一档说不出（不是 0 点），分位基数不够也不出。
  const facts = factsOf([29])
  expect(facts.find(fact => fact.metric === 'fear-greed-band')?.value).toBe('fear')
  expect(facts.find(fact => fact.metric === 'fear-greed-band-streak-days')?.value).toBe(1)
  expect(facts.some(fact => fact.metric === 'fear-greed-previous-band')).toBe(false)
  expect(facts.some(fact => fact.metric === 'fear-greed-change-points')).toBe(false)
  expect(facts.some(fact => fact.metric === 'fear-greed-percentile')).toBe(false)
})

function factsOfCaveats(scores: readonly number[]): { facts: readonly AgentFact[]; caveats: Set<string> } {
  return project({
    index: greed({ score: scores[0]!, bucket: resolveFearGreedSnapshotBucket(scores[0]!)! }),
    series: indexSeries(scores),
    optionSkew: skew()
  })
}

function factsOf(scores: readonly number[]): readonly AgentFact[] {
  return project({
    index: greed({ score: scores[0]!, bucket: resolveFearGreedSnapshotBucket(scores[0]!)! }),
    series: indexSeries(scores),
    optionSkew: skew()
  }).facts
}

it('readSentimentLegs carries VIX and DVOL from the same card instead of dropping them', async () => {
  const vix: VixCardSection = { state: 'available', unit: 'index', latestDay: DAY, readings: [{ day: DAY, value: 20.5 }] }
  const dvol: DvolCardSection = {
    state: 'connected',
    btc: { state: 'available', index: 'BTC', value: 50.2, observedAt: '2026-11-27T06:00:00.000Z', day: DAY, unit: 'index', stale: false },
    eth: { state: 'empty' }
  }
  const card: SentimentOptionsCardResult = {
    asOf: AS_OF, windowDays: 30, timeZone: 'UTC',
    fearGreed: indexSeries([29]),
    optionSkew: skew(),
    vix,
    dvol,
    price: { state: 'empty' }
  }
  const legs = await readSentimentLegs({
    queryFearGreedSnapshot: async () => greed(),
    querySentimentOptionsCard: async () => card
  }, AS_OF, async (read) => read())
  expect(legs.vix).toEqual(vix)
  expect(legs.dvol).toEqual(dvol)
  const missing = await readSentimentLegs({ queryFearGreedSnapshot: async () => greed() }, AS_OF, async (read) => read())
  expect(missing.vix).toBeUndefined()
  expect(missing.dvol).toBeUndefined()
})


it('appends only the VIX / DVOL facts through the standalone entry the daily snapshot can call', () => {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const count = projectSentimentVolatility(
    { vix: { state: 'empty' }, dvol: { state: 'not-connected' } },
    AS_OF, facts, caveats, { fact }
  )
  expect(count).toBe(0)
  expect(facts).toEqual([])
  expect([...caveats].sort()).toEqual(['dvol-not-connected', 'vix-unavailable'])
})
