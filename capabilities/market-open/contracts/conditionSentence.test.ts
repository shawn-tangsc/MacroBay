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
    expect(zh).toBe('BTC 资金费率（每 8 小时结算确认）高于 0.05 就不算数')
    expect(en).toBe('BTC funding rate (confirmed at each 8-hour settlement) above 0.05 means it no longer counts')
    expect(zh).not.toContain('derivatives')
    expect(zh).not.toContain('funding-rate-percent')
    expect(conditionTriggerPhraseOf(resolved, levels, 'zh-CN')).toBe('BTC 资金费率（每 8 小时结算确认）高于 0.05')
  })

  it('日频利率读数写成「每日确认」；读数变化句用上行/下行', () => {
    const condition: InvalidationCondition = {
      kind: 'reading-change',
      reading: { capability: 'macro-research', metric: 'us-10y-yield', subject: 'us-treasury' },
      comparator: 'above', delta: 0.1, windowEnd: '2026-12-27T00:00:00.000Z'
    }
    expect(conditionSentenceOf({ condition }, levels, 'zh-CN'))
      .toBe('美债 10 年期收益率（每日确认）上行达到 0.1 就不算数')
    expect(conditionSentenceOf({ condition }, levels, 'en-US'))
      .toBe('US 10-year Treasury yield (confirmed daily) moves up by 0.1 or more and it no longer counts')
  })

  it('未注册读数回退为通用名称，仍不印内部键', () => {
    const name = readingDisplayNameOf({ capability: 'unknown-cap', metric: 'm', subject: 's' }, 'zh-CN')
    expect(name).toBe('该读数')
    expect(name).not.toContain('unknown-cap')
  })

  it('observedValueLabelOf：读数类写「读数 X」，价格类按确认方式写「收 X / 当时 X」', () => {
    expect(observedValueLabelOf('reading', 56, 'zh-CN')).toBe('读数 56')
    expect(observedValueLabelOf('reading', 4.6, 'en-US')).toBe('reading 4.6')
    expect(observedValueLabelOf('1h-close', 93010, 'zh-CN')).toBe('收 93,010')
    expect(observedValueLabelOf('utc-day-close', 93010, 'en-US')).toBe('closed at 93,010')
    expect(observedValueLabelOf('quote', 88900, 'zh-CN')).toBe('当时 88,900')
  })
})
