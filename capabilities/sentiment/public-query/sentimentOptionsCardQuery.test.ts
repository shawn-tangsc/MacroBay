import { describe, expect, it, vi } from 'vitest'

import type { DvolCardSection as SentimentOptionsCardDvol } from '../contracts'
import type { FearGreedPipeline } from './fearGreedDailyPoints'
import { computeOptionSkewDirection } from './sentimentOptionsCardPolicy'
import { querySentimentOptionsCard, type OptionSkewStoredPoint } from './sentimentOptionsCardQuery'

type MetricIntelligenceEvent = {
  metricEventId: string; itemId?: string; sourceId: string; metricKey: string; metricName?: string; metricKind?: string
  actual?: unknown; releaseTime?: string; comparisonBasis?: string; surpriseDirection?: string; metricVersion?: string
  [key: string]: unknown
}

type IntelligenceItem = {
  itemId?: string; primaryRawRecordId?: string; canonicalDedupeKey?: string; sourceId?: string; eventType?: string
  title?: string; sourceCategory?: string; sourceTrust?: string; detectedAt?: string; timelineStatus?: string
  normalizerVersion?: string; [key: string]: unknown
}

const asOf = '2026-11-21T12:00:00.000Z'

describe('querySentimentOptionsCard', () => {
  it('fails closed for an invalid as-of, timezone or window', () => {
    for (const input of [
      { asOf: '2026-11-21T12:00:00Z', timeZone: 'Asia/Shanghai', windowDays: 30 as const },
      { asOf, timeZone: 'Mars/Olympus', windowDays: 30 as const },
      { asOf, timeZone: 'Asia/Shanghai', windowDays: 45 as never }
    ]) {
      expect(querySentimentOptionsCard({ ...input, pipeline: pipeline({}) })).toEqual({
        asOf: input.asOf,
        windowDays: input.windowDays,
        timeZone: input.timeZone,
        fearGreed: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' },
        optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' },
        vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' },
        dvol: { state: 'not-connected' },
        price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
      })
    }
  })

  it('returns the latest day, a 30-day series and the percentile when 340 days are covered', () => {
    const fixture = history(340, (index) => index === 0 ? 50 : index <= 300 ? 10 : 90)
    const result = querySentimentOptionsCard({ asOf, timeZone: 'Asia/Shanghai', windowDays: 30, pipeline: pipeline(fixture) })

    expect(result.fearGreed.state).toBe('available')
    if (result.fearGreed.state !== 'available') return
    expect(result.fearGreed).toMatchObject({ score: 50, bucket: 'neutral', latestDay: '2026-11-19', daysAgo: 2, stale: true, seriesStart: '2025-12-15' })
    // 30 calendar days ending on the as-of day; the last two have no point yet (the source lags),
    // and that gap stays a gap rather than being filled.
    expect(result.fearGreed.points.map((point) => point.day)).toEqual([
      '2026-11-19', '2026-11-18', '2026-11-17', ...Array.from({ length: 25 }, (_unused, index) => dayBefore('2026-11-16', index))
    ])
    expect(result.fearGreed.percentile).toEqual({ value: 88, basisDays: 340, from: '2025-12-15', to: '2026-11-19' })
  })

  it('does not call 120 days a year: the percentile is absent, not zero', () => {
    const result = querySentimentOptionsCard({ asOf, timeZone: 'Asia/Shanghai', windowDays: 30, pipeline: pipeline(history(120, (index) => index)) })

    expect(result.fearGreed.state).toBe('available')
    if (result.fearGreed.state !== 'available') return
    expect(result.fearGreed.percentile).toBeUndefined()
  })

  it('clamps days-ago at 0 when the reader local day is behind the source day', () => {
    const result = querySentimentOptionsCard({
      asOf: '2026-11-19T02:00:00.000Z',
      timeZone: 'America/Los_Angeles',
      windowDays: 30,
      pipeline: pipeline(history(30, () => 40))
    })

    expect(result.fearGreed.state).toBe('available')
    if (result.fearGreed.state !== 'available') return
    expect(result.fearGreed.latestDay).toBe('2026-11-19')
    expect(result.fearGreed.daysAgo).toBe(0)
  })

  it('marks a reading older than 36 hours as stale but keeps the value', () => {
    const result = querySentimentOptionsCard({ asOf, timeZone: 'Asia/Shanghai', windowDays: 30, pipeline: pipeline(history(30, () => 40)) })

    expect(result.fearGreed.state).toBe('available')
    if (result.fearGreed.state !== 'available') return
    expect(result.fearGreed.stale).toBe(true)
    expect(result.fearGreed.score).toBe(40)
  })

  it('returns empty for the fear side when the store has no visible day at all', () => {
    const result = querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30, pipeline: pipeline({}) })
    expect(result.fearGreed).toEqual({ state: 'empty' })
  })

  it('reads "not connected" for the skew half while the source is planned, without touching a store', () => {
    // 就绪度**由用例给**，不读注册表：源从 planned 走到 live 是数据事实，注册表一改这条路就不红了。
    // 这条守的是「planned/pending → not-connected 且不碰 store」，与源今天是什么档无关。
    const readOptionSkew = vi.fn(() => ({ points: [] }))
    const result = querySentimentOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30, pipeline: pipeline(history(30, () => 40)), readOptionSkew, readSkewReadiness: () => 'planned' })

    expect(result.optionSkew).toEqual({ state: 'not-connected' })
    expect(readOptionSkew).not.toHaveBeenCalled()
  })

  it('separates "no skew day yet" from "the latest pull failed"', () => {
    const base = { asOf, timeZone: 'UTC', windowDays: 30 as const, pipeline: pipeline(history(30, () => 40)), readSkewReadiness: () => 'live' }
    expect(querySentimentOptionsCard({ ...base, readOptionSkew: () => ({ points: [] }) }).optionSkew).toEqual({ state: 'empty' })
    expect(querySentimentOptionsCard({ ...base, readOptionSkew: () => ({ points: [], lastFailureCause: 'upstream-http-error' }) }).optionSkew)
      .toEqual({ state: 'unavailable', failureCode: 'option-skew-collect-unavailable', cause: 'upstream-http-error' })
  })

  it('degrades only the skew half when the store cannot be read', () => {
    // A corrupt or unreadable point store must not take the fear-greed half down with it: the card
    // reports one leg as unreadable and keeps the other.
    const result = querySentimentOptionsCard({
      asOf,
      timeZone: 'UTC',
      windowDays: 30,
      pipeline: pipeline(history(30, () => 40)),
      readSkewReadiness: () => 'live',
      readOptionSkew: () => { throw new Error('option-skew store is unreadable') }
    })
    expect(result.optionSkew).toEqual({ state: 'unavailable', failureCode: 'option-skew-query-unavailable' })
    expect(result.fearGreed.state).toBe('available')
  })

  it('computes skew direction from the whole series, not from the chart window', () => {
    const points = skewHistory([3.0, 2.8, 2.6, 2.4, 2.2, 2.0, 1.8, 1.6, 1.4, 1.2])
    const base = { asOf, timeZone: 'UTC', pipeline: pipeline(history(30, () => 40)), readOptionSkew: () => ({ points }), readSkewReadiness: () => 'live' }

    const wide = querySentimentOptionsCard({ ...base, windowDays: 90 })
    const narrow = querySentimentOptionsCard({ ...base, windowDays: 30 })

    expect(wide.optionSkew.state).toBe('available')
    expect(narrow.optionSkew.state).toBe('available')
    if (wide.optionSkew.state !== 'available' || narrow.optionSkew.state !== 'available') return
    expect(wide.optionSkew.direction).toEqual({ kind: 'steeper' })
    expect(narrow.optionSkew.direction).toEqual({ kind: 'steeper' })
    expect(wide.optionSkew.points.length).toBe(10)
  })
})

describe('the VIX series on the same card', () => {
  const opening = { asOf, timeZone: 'Asia/Shanghai', windowDays: 30 as const, pipeline: pipeline({}) }

  it('is unavailable when no reader is wired, and never a zero-filled series', () => {
    expect(querySentimentOptionsCard(opening).vix).toEqual({ state: 'unavailable', failureCode: 'vix-query-unavailable' })
  })

  it('reads every stored day inside the window, newest first, one point per day', () => {
    const result = querySentimentOptionsCard({
      ...opening,
      readVixRecent: () => [
        { atMs: Date.UTC(2026, 10, 20), value: 26.23 },
        { atMs: Date.UTC(2026, 10, 19), value: 20.73 },
        { atMs: Date.UTC(2026, 10, 19), value: 99 },          // 同一天的第二行不覆盖第一行
        { atMs: Date.UTC(2026, 9, 1), value: 12 }              // 窗口外，卡片不问
      ]
    })
    expect(result.vix).toEqual({
      state: 'available', unit: 'index', latestDay: '2026-11-20',
      readings: [{ day: '2026-11-20', value: 26.23 }, { day: '2026-11-19', value: 20.73 }]
    })
  })

  it('separates "no day in the window" from "read failed"', () => {
    expect(querySentimentOptionsCard({ ...opening, readVixRecent: () => [] }).vix).toEqual({ state: 'empty' })
    expect(querySentimentOptionsCard({
      ...opening,
      readVixRecent: () => { throw new Error('disk') }
    }).vix).toEqual({ state: 'unavailable', failureCode: 'vix-query-unavailable' })
  })

  it('drops a row that is not a usable reading instead of guessing a day', () => {
    const result = querySentimentOptionsCard({
      ...opening,
      readVixRecent: () => [{ atMs: Number.NaN, value: 20 }, { atMs: Date.UTC(2026, 10, 18), value: 19.08 }]
    })
    expect(result.vix).toEqual({
      state: 'available', unit: 'index', latestDay: '2026-11-18',
      readings: [{ day: '2026-11-18', value: 19.08 }]
    })
  })
})

describe('the price sentence shares the legend window', () => {
  /**
   * 反证（用户/Chief 2026-12-13 真机）：恐惧贪婪读到 11-20、VIX 停在 11-18 时，
   * 卡底那句的末日必须是 **VIX 那天**（= 图例的「截至」），不能跟着恐惧贪婪走到 11-20——
   * 否则同一句话里「同期」两端差两天。把末日改回「恐惧贪婪最后一天」这里就红。
   */
  const opening = { asOf, timeZone: 'Asia/Shanghai', windowDays: 30 as const, pipeline: pipeline({}) }
  const fearGreedDays = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']

  it('ends the price leg on the VIX latest day when fear-greed runs longer', () => {
    const result = querySentimentOptionsCard({
      ...opening,
      pipeline: pipeline({
        metrics: fearGreedDays.map((day, index) => ({
          metricEventId: `metric-${day}`, itemId: `item-${day}`, sourceId: 'alternative-fear-greed',
          metricKey: 'FEAR_GREED_INDEX', metricName: 'Fear & Greed Index', metricKind: 'fear-greed',
          actual: 20 + index, releaseTime: `${day}T00:00:00.000Z`,
          comparisonBasis: 'level', surpriseDirection: 'unknown', metricVersion: 'v1'
        })),
        items: fearGreedDays.map((day) => ({
          itemId: `item-${day}`, primaryRawRecordId: `raw-${day}`, canonicalDedupeKey: `dedupe-${day}`,
          sourceId: 'alternative-fear-greed', eventType: 'metric', title: 'Fear & Greed', sourceCategory: 'metric',
          sourceTrust: 'aggregator', detectedAt: `${day}T00:00:00.000Z`, timelineStatus: 'evaluated', normalizerVersion: 'v1'
        }))
      }),
      readVixRecent: () => [
        { atMs: Date.UTC(2026, 10, 18), value: 24.56 },
        { atMs: Date.UTC(2026, 10, 17), value: 25.46 },
        { atMs: Date.UTC(2026, 10, 16), value: 22.91 }
      ],
      readBtcDayClose: (day) => ({ value: day === '2026-11-16' ? 100 : 90, observedAt: `${day}T23:59:00.000Z` })
    })

    expect(result.vix.state).toBe('available')
    expect(result.price.state).toBe('available')
    if (result.price.state !== 'available' || result.vix.state !== 'available') return
    // 图例的「截至」就是 VIX 最新日；价格末日必须与它同一天，而不是 11-20。
    expect(result.price.to.day).toBe(result.vix.latestDay)
    expect(result.price.to.day).toBe('2026-11-18')
    // 11-16 → 11-18 是 3 个自然日（首末都算），卡底那句的「近 N 天」读它，不写死 30。
    expect(result.price.spanDays).toBe(3)
    expect(result.price.pct).toBe(-10)
  })
})

describe('the BTC price leg behind the card-bottom sentence', () => {
  const opening = { asOf, timeZone: 'Asia/Shanghai' as never, windowDays: 30 as const, pipeline: pipeline({}) }
  const base = { ...opening, timeZone: 'UTC' }
  const fearGreedHistory = (days: readonly string[]) => ({
    metrics: days.map((day, index): MetricIntelligenceEvent => ({
      metricEventId: `metric-${day}`, itemId: `item-${day}`, sourceId: 'alternative-fear-greed',
      metricKey: 'FEAR_GREED_INDEX', metricName: 'Fear & Greed Index', metricKind: 'fear-greed',
      actual: 20 + index, releaseTime: `${day}T00:00:00.000Z`,
      comparisonBasis: 'level', surpriseDirection: 'unknown', metricVersion: 'v1'
    })),
    items: days.map((day): IntelligenceItem => ({
      itemId: `item-${day}`, primaryRawRecordId: `raw-${day}`, canonicalDedupeKey: `dedupe-${day}`,
      sourceId: 'alternative-fear-greed', eventType: 'metric', title: 'Fear & Greed', sourceCategory: 'metric',
      sourceTrust: 'aggregator', detectedAt: `${day}T00:00:00.000Z`, timelineStatus: 'evaluated', normalizerVersion: 'v1'
    }))
  })
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']
  const withVix = (latest: string) => [
    { atMs: Date.parse(`${latest}T00:00:00.000Z`), value: 24.56 },
    { atMs: Date.parse('2026-11-16T00:00:00.000Z'), value: 22.91 }
  ]
  const ready = {
    ...base,
    pipeline: pipeline(fearGreedHistory(days)),
    readVixRecent: () => withVix('2026-11-19')
  }

  it('is unavailable when no reader is injected — the sentence is not drawn from a guess', () => {
    // 守卫 a：注入缺失是「读不到」，不是「没有」。
    expect(querySentimentOptionsCard(ready).price).toEqual({ state: 'unavailable', failureCode: 'btc-price-query-unavailable' })
  })

  it('is empty when either end has no close, and never borrows the other end', () => {
    // 守卫 b：只给一端 → empty，不拿那一端顶替另一端。
    expect(querySentimentOptionsCard({
      ...ready,
      readBtcDayClose: (day) => day === '2026-11-16' ? { value: 100, observedAt: '2026-11-16T23:59:00.000Z' } : undefined
    }).price).toEqual({ state: 'empty' })
  })

  it('does not treat a day that has not finished as a closed day', () => {
    // 守卫 c：asOf 11-21 12:00 时，末日（VIX 最新日 11-19）已走完 → 可用；把 asOf 换成 11-19 06:00，
    // 末日那 24 小时还没走完，读函数就算给了值也不许当成已发生（不拿盘中最后一根顶成收盘）。
    expect(querySentimentOptionsCard({
      ...ready,
      readBtcDayClose: (day) => ({ value: day === '2026-11-16' ? 100 : 90, observedAt: `${day}T23:59:00.000Z` })
    }).price.state).toBe('available')

    const midDay = querySentimentOptionsCard({
      ...ready,
      asOf: '2026-11-19T06:00:00.000Z',
      readBtcDayClose: (day) => ({ value: day === '2026-11-16' ? 100 : 90, observedAt: `${day}T23:59:00.000Z` })
    })
    expect(midDay.price.state).toBe('empty')
  })

  it('hands each read the as-of of this query, not the one from wiring time', () => {
    // 守卫 c 的第二面：asOf 必须逐次传下去；固化在装配处的那一刻这里就红。
    const seen: number[] = []
    querySentimentOptionsCard({
      ...ready,
      readBtcDayClose: (day, asOfMs) => { seen.push(asOfMs); return { value: 100, observedAt: `${day}T23:59:00.000Z` } }
    })
    expect(seen).toEqual([Date.parse(asOf), Date.parse(asOf)])
  })
})

describe('the DVOL legs on the same card', () => {
  const opening = { asOf, timeZone: 'Shanghai' as never, windowDays: 30 as const, pipeline: pipeline({}) }
  const base = { ...opening, timeZone: 'UTC' }
  const available = (index: 'BTC' | 'ETH', value: number, observedAt: string) =>
    ({ state: 'available' as const, index, value, observedAt, unit: 'index' as const })

  it('is not-connected when no reader is wired, which is not an empty reading', () => {
    expect(querySentimentOptionsCard(base).dvol).toEqual({ state: 'not-connected' })
  })

  it('reads BTC and ETH separately, each with its own collection time and UTC day', () => {
    const result = querySentimentOptionsCard({
      ...base,
      readDvol: (index) => index === 'BTC'
        ? available('BTC', 66.6, '2026-11-21T06:32:59.159Z')
        : available('ETH', 71.82, '2026-11-19T06:32:59.159Z')
    })
    expect(result.dvol).toEqual({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-11-21T06:32:59.159Z', day: '2026-11-21', unit: 'index', stale: false },
      // 11-19 06:32 → asOf 11-21 12:00 是 53.5 小时，过 36 小时算旧；旧照旧给读数，不当缺。
      eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-11-19T06:32:59.159Z', day: '2026-11-19', unit: 'index', stale: true }
    })
  })

  it('separates empty, unreadable and an unusable reading — never a zero', () => {
    const result = querySentimentOptionsCard({
      ...base,
      readDvol: (index) => index === 'BTC'
        ? { state: 'empty' as const }
        : { state: 'unavailable' as const, failureCode: 'reading-invalid' as const }
    })
    expect(result.dvol).toEqual({
      state: 'connected',
      btc: { state: 'empty' },
      eth: { state: 'unavailable', failureCode: 'dvol-reading-invalid' }
    })
    expect(querySentimentOptionsCard({
      ...base,
      readDvol: () => { throw new Error('disk') }
    }).dvol).toEqual({
      state: 'connected',
      btc: { state: 'unavailable', failureCode: 'dvol-query-unavailable' },
      eth: { state: 'unavailable', failureCode: 'dvol-query-unavailable' }
    })
  })

  it('marks stale past 36 hours and keeps 36 hours exactly as fresh', () => {
    // 阈值边界：36 小时整不算旧（`>` 不是 `>=`），36 小时零 1 分算旧。
    const asOfMs = Date.parse(asOf)
    const at = (hours: number) => new Date(asOfMs - hours * 3_600_000).toISOString()
    const dvolAt = (hours: number) => querySentimentOptionsCard({
      ...base,
      readDvol: () => available('BTC', 66.6, at(hours))
    }).dvol as Extract<SentimentOptionsCardDvol, { state: 'connected' }>
    const exactly = dvolAt(36).btc
    expect(exactly.state === 'available' && exactly.stale).toBe(false)
    const older = dvolAt(36.0167).btc
    expect(older.state === 'available' && older.stale).toBe(true)
  })
})

describe('computeOptionSkewDirection', () => {
  const day = (offset: number): string => new Date(Date.parse('2026-11-19T00:00:00.000Z') - offset * 86_400_000).toISOString().slice(0, 10)
  const series = (values: number[]): Array<{ day: string; riskReversal: number }> => values.map((riskReversal, index) => ({ day: day(index), riskReversal }))

  it('is stale before anything else when the latest day is more than two days old', () => {
    expect(computeOptionSkewDirection({ points: series([3, 2, 1, 0, -1]), daysAgo: 3 })).toEqual({ kind: 'unknown', reason: 'stale' })
  })

  it('is insufficient below five non-empty days', () => {
    expect(computeOptionSkewDirection({ points: series([3, 2, 1, 0]), daysAgo: 0 })).toEqual({ kind: 'unknown', reason: 'insufficient' })
  })

  it('is discontinuous when five points span more than ten days', () => {
    const points = [
      { day: day(0), riskReversal: 3 },
      { day: day(4), riskReversal: 2 },
      { day: day(8), riskReversal: 1 },
      { day: day(12), riskReversal: 0 },
      { day: day(16), riskReversal: -1 }
    ]
    expect(computeOptionSkewDirection({ points, daysAgo: 0 })).toEqual({ kind: 'unknown', reason: 'discontinuous' })
  })

  it('treats less than half a point as "basically unchanged"', () => {
    expect(computeOptionSkewDirection({ points: series([3, 2.9, 3.1, 3.0, 2.6]), daysAgo: 0 })).toEqual({ kind: 'flat' })
  })

  it('names the two directions', () => {
    expect(computeOptionSkewDirection({ points: series([3, 2.5, 2, 1.5, 1]), daysAgo: 0 })).toEqual({ kind: 'steeper' })
    expect(computeOptionSkewDirection({ points: series([1, 1.5, 2, 2.5, 3]), daysAgo: 0 })).toEqual({ kind: 'flatter' })
  })
})

function dayBefore(anchor: string, offset: number): string {
  return new Date(Date.parse(`${anchor}T00:00:00.000Z`) - offset * 86_400_000).toISOString().slice(0, 10)
}

function history(days: number, scoreFor: (index: number) => number): { metrics: MetricIntelligenceEvent[]; items: IntelligenceItem[] } {
  const metrics: MetricIntelligenceEvent[] = []
  const items: IntelligenceItem[] = []
  for (let index = 0; index < days; index += 1) {
    const releaseTime = new Date(Date.parse('2026-11-19T00:00:00.000Z') - index * 86_400_000).toISOString()
    const id = `item-${index}`
    metrics.push({
      metricEventId: `metric-${index}`, itemId: id, sourceId: 'alternative-fear-greed', metricKey: 'FEAR_GREED_INDEX',
      metricName: 'Fear & Greed Index', metricKind: 'fear-greed', actual: scoreFor(index), releaseTime,
      comparisonBasis: 'level', surpriseDirection: 'unknown', metricVersion: 'v1'
    })
    items.push({
      itemId: id, primaryRawRecordId: `raw-${index}`, canonicalDedupeKey: `dedupe-${index}`, sourceId: 'alternative-fear-greed',
      eventType: 'metric', title: 'Fear & Greed', sourceCategory: 'metric', sourceTrust: 'aggregator',
      detectedAt: releaseTime, timelineStatus: 'evaluated', normalizerVersion: 'v1'
    })
  }
  return { metrics, items }
}

function skewHistory(values: number[]): OptionSkewStoredPoint[] {
  return values.map((riskReversal, index) => {
    const observedAt = new Date(Date.parse('2026-11-19T08:00:00.000Z') - index * 86_400_000).toISOString()
    return {
      day: observedAt.slice(0, 10), observedAt, riskReversal, putIv25: 55 + riskReversal / 2, callIv25: 55 - riskReversal / 2,
      tenorDays: 30, expiries: ['2026-12-18T08:00:00.000Z', '2027-01-15T08:00:00.000Z']
    }
  })
}

function pipeline(input: { metrics?: MetricIntelligenceEvent[]; items?: IntelligenceItem[] }): FearGreedPipeline {
  return {
    listMetricEvents: () => input.metrics ?? [],
    listItems: () => input.items ?? []
  }
}
