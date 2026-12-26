import { describe, expect, it } from 'vitest'

import type { InvalidationCondition } from './verdictRecord'
import {
  conditionSentenceOf,
  conditionTriggerPhraseOf,
  observedValueLabelOf,
  readingDisplayNameOf
} from './conditionSentence'

const levels = { above: { price: 93000 }, below: { price: 89000 }, startPrice: 90000 }

describe('失效条件读者句：读数可读名 + 确认周期，不露内部键', () => {
  it('注册读数用可读名与周期词；中英一致；不出现 capability/metric/subject', () => {
    const condition: InvalidationCondition = {
      kind: 'reading-level',
      reading: { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' },
      comparator: 'above', level: 0.05, windowEnd: '2026-12-27T00:00:00.000Z'
    }
    const resolved = { condition }
    const zh = conditionSentenceOf(resolved, levels, 'zh-CN')
    const en = conditionSentenceOf(resolved, levels, 'en-US')
    expect(zh).toBe('BTC 资金费率读到 0.05% 以上就不算数（每 8 小时确认）')
    expect(en).toBe('No longer counts if BTC funding rate reads at or above 0.05% (confirmed every 8 hours)')
    expect(zh).not.toContain('derivatives')
    expect(zh).not.toContain('funding-rate-percent')
    expect(conditionTriggerPhraseOf(resolved, levels, 'zh-CN')).toBe('BTC 资金费率读到 0.05% 以上（每 8 小时确认）')
  })

  it('日频利率读数写成「每日确认」；读数变化句用上行/下行', () => {
    const condition: InvalidationCondition = {
      kind: 'reading-change',
      reading: { capability: 'macro-research', metric: 'us-10y-yield', subject: 'us-treasury' },
      comparator: 'above', delta: 0.1, windowEnd: '2026-12-27T00:00:00.000Z'
    }
    expect(conditionSentenceOf({ condition }, levels, 'zh-CN'))
      .toBe('10 年期美债收益率较发布时上升达到 0.1% 就不算数（每日确认）')
    expect(conditionSentenceOf({ condition }, levels, 'en-US'))
      .toBe('No longer counts if 10-year Treasury yield rises by at least 0.1% from its level at publication (confirmed daily)')
  })

  it('未注册读数回退为通用名称，仍不印内部键', () => {
    const name = readingDisplayNameOf({ capability: 'unknown-cap', metric: 'm', subject: 's' }, 'zh-CN')
    expect(name).toBe('该读数')
    expect(name).not.toContain('unknown-cap')
  })

  it('observedValueLabelOf：读数类写「读数 X（含单位）」，价格类按确认方式写「收 X / 当时 X」', () => {
    expect(observedValueLabelOf('reading', 56, 'zh-CN')).toBe('读数 56')
    expect(observedValueLabelOf('reading', 4.6, 'en-US')).toBe('reading 4.6')
    const fearGreed = { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' }
    expect(observedValueLabelOf('reading', 56, 'zh-CN', fearGreed)).toBe('读数 56 点')
    expect(observedValueLabelOf('reading', 56, 'en-US', fearGreed)).toBe('reading 56 points')
    const funding = { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' }
    expect(observedValueLabelOf('reading', 0.05, 'zh-CN', funding)).toBe('读数 0.05%')
    const oi = { capability: 'derivatives', metric: 'open-interest-notional-usd', subject: 'BTC' }
    expect(observedValueLabelOf('reading', 240_000_000, 'zh-CN', oi)).toBe('读数 2.4 亿美元')
    expect(observedValueLabelOf('reading', 240_000_000, 'en-US', oi)).toBe('reading $240m')
    expect(observedValueLabelOf('1h-close', 93010, 'zh-CN')).toBe('收 93,010')
    expect(observedValueLabelOf('utc-day-close', 93010, 'en-US')).toBe('closed at 93,010')
    expect(observedValueLabelOf('quote', 88900, 'zh-CN')).toBe('当时 88,900')
  })

  it('单位按 §20.4：美元可读金额、点、波动点、个百分点；周期词不嵌进名字里', () => {
    const oi = { capability: 'derivatives', metric: 'open-interest-notional-usd', subject: 'BTC' }
    const oiSentence: InvalidationCondition = {
      kind: 'reading-change', reading: oi, comparator: 'above', delta: 240_000_000, windowEnd: '2026-12-27T00:00:00.000Z'
    }
    expect(conditionSentenceOf({ condition: oiSentence }, levels, 'zh-CN'))
      .toBe('BTC 永续未平仓名义额较发布时上升达到 2.4 亿美元 就不算数（每小时确认）')
    expect(conditionSentenceOf({ condition: oiSentence }, levels, 'en-US'))
      .toBe('No longer counts if BTC perpetual open interest (notional) rises by at least $240m from its level at publication (confirmed hourly)')

    const spread: InvalidationCondition = {
      kind: 'reading-change',
      reading: { capability: 'macro-research', metric: 'us-10y-2y-term-spread', subject: 'us-treasury' },
      comparator: 'above', delta: 0.1, windowEnd: '2026-12-27T00:00:00.000Z'
    }
    expect(conditionSentenceOf({ condition: spread }, levels, 'zh-CN'))
      .toBe('10 年期与 2 年期美债利差较发布时上升达到 0.1 个百分点 就不算数（每日确认）')

    const skew: InvalidationCondition = {
      kind: 'reading-level',
      reading: { capability: 'sentiment', metric: 'option-skew-risk-reversal-points', subject: 'market' },
      comparator: 'below', level: 5, windowEnd: '2026-12-27T00:00:00.000Z'
    }
    expect(conditionSentenceOf({ condition: skew }, levels, 'zh-CN'))
      .toBe('BTC 期权偏斜（25Δ，30 天）读到 5 波动点 以下就不算数（每日确认）')
    expect(readingDisplayNameOf({ capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' }, 'zh-CN'))
      .toBe('BTC 资金费率')
  })
})
