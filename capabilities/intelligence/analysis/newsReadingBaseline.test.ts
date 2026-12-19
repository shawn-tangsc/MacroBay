import { describe, expect, it } from 'vitest'

import type { AgentFact } from '@capabilities/briefing/browser'
import { mergeAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import {
  NEWS_READING_BASELINE_MAX_GAP_MS,
  newsNoBaselineNoticeOf,
  newsReadingBaselineLineOf as capabilityNewsReadingBaselineLineOf,
  newsReadingBaselinesHaveComparison,
  newsReadingBaselinesOf,
  newsReadingGapTextOf,
  type NewsReadingHistoryLookup
} from './newsReadingBaseline'

const testVocabulary = mergeAnalysisModelVocabulary({
  subject: { BTC: 'BTC' },
  metric: { 'etf-net-flow-usd': 'ETF 净流入', 'funding-rate-percent': '资金费率' }
})
const newsReadingBaselineLineOf = (
  baseline: Parameters<typeof capabilityNewsReadingBaselineLineOf>[0]
) => capabilityNewsReadingBaselineLineOf(baseline, 'zh-CN', undefined, testVocabulary)

/**
 * 对比基线（Chief 2026-12-14 派）：快讯里「和上一期比差多少」这一段的数据。
 *
 * 守三件能反向变红的事：
 * 1. 同主语的上一期观测 → 带差值与前后的时间间隔，差值由代码算（不是让模型减）；
 * 2. 没有上一期（只有一条观测 / 主语不同 / 单位不同 / 现值不是数）→ 只给现值，**不写 0**；
 * 3. 题面那一行只有一种拼法：`指标 = 现值（时点）｜上一期 值（时点，间隔）｜变动 差值`。
 */

const fact = (overrides: Partial<AgentFact> & Pick<AgentFact, 'factId' | 'value' | 'observedAt'>): AgentFact => ({
  domain: 'capital',
  subject: 'BTC',
  metric: 'etf-net-flow-usd',
  unit: 'USD',
  sourceId: 'cryptoetf-etf-flows',
  sourceLabel: 'cryptoetf-etf-flows',
  asOf: '2026-12-13T10:59:20.005Z',
  freshness: 'fresh',
  comparability: 'comparable',
  evidenceRefId: 'ev-1',
  ...overrides
})

describe('newsReadingBaselinesOf：上一期、变动、间隔', () => {
  it('同指标多期：取严格更早的最近一条，差值由代码算、间隔正确', () => {
    const previous = fact({ factId: 'f-prev', value: -40_800_000, observedAt: '2026-12-10T00:00:00.000Z' })
    const current = fact({ factId: 'f-now', value: -197_200_000, observedAt: '2026-12-11T00:00:00.000Z' })
    const older = fact({ factId: 'f-old', value: 177_100_000, observedAt: '2026-12-09T00:00:00.000Z' })

    const [reading] = newsReadingBaselinesOf([current], [older, previous, current])
    expect(reading?.previous).toEqual({ value: -40_800_000, observedAt: '2026-12-10T00:00:00.000Z', unit: 'USD' })
    expect(reading?.delta).toBe(-156_400_000)
    expect(reading?.gapMs).toBe(86_400_000)
  })

  it('只有一条观测：没有上一期，不拿 0 顶，行里也不出现「上一期」', () => {
    const only = fact({ factId: 'f-1', value: 12_300_000, observedAt: '2026-12-11T00:00:00.000Z' })
    const [reading] = newsReadingBaselinesOf([only], [only])
    expect(reading?.previous).toBeUndefined()
    expect(reading?.delta).toBeUndefined()
    expect(newsReadingBaselineLineOf(reading!)).not.toContain('上一期')
    expect(newsReadingBaselineLineOf(reading!)).not.toContain('变动')
  })

  it('不同主语的同名指标不算一条序列（BTC 不拿 ETH 当上一期）', () => {
    const eth = fact({ factId: 'f-eth', subject: 'ETH', value: -3_000_000, observedAt: '2026-12-10T00:00:00.000Z' })
    const btc = fact({ factId: 'f-btc', value: -197_200_000, observedAt: '2026-12-11T00:00:00.000Z' })
    const reading = newsReadingBaselinesOf([btc], [eth, btc])[0]
    expect(reading?.previous).toBeUndefined()
  })

  it('单位不同不算可比（USD 与 percent 不互相减）', () => {
    const otherUnit = fact({ factId: 'f-pct', metric: 'etf-net-flow-usd', unit: 'percent', value: 0.5, observedAt: '2026-12-10T00:00:00.000Z' })
    const current = fact({ factId: 'f-usd', value: 100, observedAt: '2026-12-11T00:00:00.000Z' })
    expect(newsReadingBaselinesOf([current], [otherUnit, current])[0]?.previous).toBeUndefined()
  })

  it('现值不是数（字符串/空）：只给现值，不算差值', () => {
    const previous = fact({ factId: 'f-prev', value: 1, observedAt: '2026-12-10T00:00:00.000Z' })
    const current = fact({ factId: 'f-text', value: 'n/a', observedAt: '2026-12-11T00:00:00.000Z' })
    const reading = newsReadingBaselinesOf([current], [previous, current])[0]
    expect(reading?.delta).toBeUndefined()
    expect(reading?.previous).toBeUndefined()
  })

  it('同一时刻的两条不算上一期（严格更早才算）', () => {
    const twin = fact({ factId: 'f-twin', value: 1, observedAt: '2026-12-11T00:00:00.000Z' })
    const current = fact({ factId: 'f-now', value: 2, observedAt: '2026-12-11T00:00:00.000Z' })
    expect(newsReadingBaselinesOf([current], [twin, current])[0]?.previous).toBeUndefined()
  })
})

describe('题面那一行：唯一拼法', () => {
  it('有上一期：指标 = 现值（时点）｜上一期 值（时点，间隔）｜变动 差值', () => {
    const previous = fact({ factId: 'f-prev', value: -40_800_000, observedAt: '2026-12-10T00:00:00.000Z' })
    const current = fact({ factId: 'f-now', value: -197_200_000, observedAt: '2026-12-11T00:00:00.000Z' })
    const line = newsReadingBaselineLineOf(newsReadingBaselinesOf([current], [previous, current])[0]!)
    expect(line).toBe(
      'BTC ETF 净流入 = -197200000 USD（12-11 00:00 UTC）｜上一期 -40800000 USD（12-10 00:00 UTC，间隔 1 天）｜变动 -156400000 USD'
    )
  })

  it('资金费率这类小数：浮点噪声收掉，差值为正带 +，间隔按小时', () => {
    const previous = fact({ factId: 'f-prev', metric: 'funding-rate-percent', unit: 'percent', value: -0.00022, observedAt: '2026-12-13T00:00:00.000Z' })
    const current = fact({ factId: 'f-now', metric: 'funding-rate-percent', unit: 'percent', value: 0.0019660000000000003, observedAt: '2026-12-13T08:00:00.000Z' })
    const line = newsReadingBaselineLineOf(newsReadingBaselinesOf([current], [previous, current])[0]!)
    expect(line).toContain('间隔 8 小时')
    expect(line).toContain('变动 +0.002186 percent')
    expect(line).not.toContain('0000000000')
  })

  it('间隔文案三档：分钟 / 小时 / 天', () => {
    expect(newsReadingGapTextOf(30 * 60_000, 'zh-CN')).toBe('30 分钟')
    expect(newsReadingGapTextOf(8 * 3_600_000, 'zh-CN')).toBe('8 小时')
    expect(newsReadingGapTextOf(3 * 86_400_000, 'zh-CN')).toBe('3 天')
    expect(newsReadingGapTextOf(8 * 3_600_000, 'en-US')).toBe('8 h')
  })
})

describe('整条新闻一条可对比的都没有：明确说一句', () => {
  it('是否带对比的判据 + 中英两句说明', () => {
    const only = fact({ factId: 'f-1', value: 1, observedAt: '2026-12-11T00:00:00.000Z' })
    const previous = fact({ factId: 'f-2', value: 2, observedAt: '2026-12-10T00:00:00.000Z' })
    expect(newsReadingBaselinesHaveComparison(newsReadingBaselinesOf([only], [only]))).toBe(false)
    expect(newsReadingBaselinesHaveComparison(newsReadingBaselinesOf([only], [only, previous]))).toBe(true)
    expect(newsNoBaselineNoticeOf('zh-CN')).toContain('这次没有可对比的上一期')
    expect(newsNoBaselineNoticeOf('en-US')).toContain('no comparable previous period')
  })
})

describe('上一期优先从历史库取（用户 2026-12-14 批）', () => {
  const DAY = 86_400_000
  const current = fact({ factId: 'f-now', value: -197_200_000, observedAt: '2026-12-11T00:00:00.000Z' })
  const snapshotPrevious = fact({ factId: 'f-snap-prev', value: -40_800_000, observedAt: '2026-12-10T00:00:00.000Z' })
  const lookupReturning = (point: { value: number; observedAt: string; unit: string | null } | undefined, seen: unknown[] = []) =>
    ((query) => {
      seen.push(query)
      return point
    }) as NewsReadingHistoryLookup

  it('历史库有上一期：用它，不用快照那条', () => {
    const seen: unknown[] = []
    const [reading] = newsReadingBaselinesOf([current], [snapshotPrevious, current], lookupReturning(
      { value: -50_000_000, observedAt: '2026-12-10T00:00:00.000Z', unit: 'USD' }, seen
    ))
    expect(reading?.previous?.value).toBe(-50_000_000)
    expect(reading?.delta).toBe(-147_200_000)
    // 查询口拿到的就是「来源 + 指标 + 标的 + 现值时刻」四样。
    expect(seen).toEqual([{ sourceId: 'cryptoetf-etf-flows', metric: 'etf-net-flow-usd', subject: 'BTC', before: '2026-12-11T00:00:00.000Z' }])
  })

  it('历史库取不到（undefined）：退回快照同期观测', () => {
    const [reading] = newsReadingBaselinesOf([current], [snapshotPrevious, current], lookupReturning(undefined))
    expect(reading?.previous?.value).toBe(-40_800_000)
    expect(reading?.delta).toBe(-156_400_000)
  })

  it('两级都没有：只给现值，不写 0', () => {
    const [reading] = newsReadingBaselinesOf([current], [current], lookupReturning(undefined))
    expect(reading?.previous).toBeUndefined()
    expect(newsReadingBaselineLineOf(reading!).includes('上一期')).toBe(false)
  })

  it('历史库那条超过 7 天：不算上一期；快照有更近的就用快照', () => {
    const [reading] = newsReadingBaselinesOf([current], [snapshotPrevious, current], lookupReturning(
      { value: -50_000_000, observedAt: '2026-11-01T00:00:00.000Z', unit: 'USD' }
    ))
    expect(reading?.previous?.value).toBe(-40_800_000)
  })

  it('历史库与快照都超过 7 天：整条无可对比（不拿旧数冒充）', () => {
    const oldSnapshot = fact({ factId: 'f-old-snap', value: -40_800_000, observedAt: '2026-11-01T00:00:00.000Z' })
    const [reading] = newsReadingBaselinesOf([current], [oldSnapshot, current], lookupReturning(
      { value: -50_000_000, observedAt: '2026-11-02T00:00:00.000Z', unit: 'USD' }
    ))
    expect(reading?.previous).toBeUndefined()
    expect(NEWS_READING_BASELINE_MAX_GAP_MS).toBe(7 * DAY)
  })

  it('历史库单位与现值不一致：不冒充可比，退回快照', () => {
    const [reading] = newsReadingBaselinesOf([current], [snapshotPrevious, current], lookupReturning(
      { value: 0.5, observedAt: '2026-12-10T00:00:00.000Z', unit: 'percent' }
    ))
    expect(reading?.previous?.value).toBe(-40_800_000)
  })

  it('历史库那条时点不早于现值：不算上一期', () => {
    const [reading] = newsReadingBaselinesOf([current], [current], lookupReturning(
      { value: -50_000_000, observedAt: '2026-12-11T00:00:00.000Z', unit: 'USD' }
    ))
    expect(reading?.previous).toBeUndefined()
  })
})
