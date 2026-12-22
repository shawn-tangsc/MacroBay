import { describe, expect, it } from 'vitest'

import { renderSessionSliceLines } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'

import { sessionOpenQuestions } from './sessionOpenQuestions'
import { sessionOpenSlicesOf } from './sessionOpenSlices'

/**
 * 盘口五问的读数切片（用户 17:3x）：每问只带它需要的那几样；Q3 只取 24 小时内的在场事件，
 * 不把整份日历塞进去。迁移自产品 `analysisSessionDialogueSlices.test.ts` 的盘口段。
 */
const fact = (metric: string, asOf: string | null, value: unknown = '1') =>
  ({ metric, value, unit: null, observedAt: asOf, ...(asOf === null ? {} : { asOf }) })
/** `scheduled-at` 的 `value` 就是**发布时刻**（不是 collected 时刻）：Q3 按它判待发布/已发布。 */
const scheduleFact = (at: string, observedAt: string) =>
  ({ metric: 'scheduled-at', value: at, unit: null, observedAt, asOf: observedAt })

describe('盘口五问的读数切片', () => {
  it('gives the past-8-hours question only 8-hour readings', () => {
    const slices = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('price-return-8h', '2026-12-06T08:42:00.000Z', 2.79),
        // 别的窗口不许进这一问：给了它，模型就会拿 24 小时的数说成 8 小时。
        fact('price-return-2h', '2026-12-06T08:42:00.000Z'),
        fact('price-return-24h', '2026-12-06T08:42:00.000Z'),
        fact('funding-rate-percent', '2026-12-06T08:00:00.000Z'),
        fact('etf-net-flow-usd', '2026-12-05T00:00:00.000Z')
      ]
    })
    const byId = new Map(slices.map(slice => [slice.id, slice.facts.map(f => f.metric)]))
    expect(byId.get('previous')).toEqual(['price-return-8h'])
    expect(byId.get('judgement')).toEqual(['funding-rate-percent', 'etf-net-flow-usd'])
    expect(byId.get('plan')).toEqual([])
    expect(byId.get('chip')).toEqual([])
  })

  it('renders each reading as one human line and never leaks internal fields', () => {
    const lines = renderSessionSliceLines({
      facts: [{
        metric: 'price-return-15m', value: 0.1285, unit: 'percent', observedAt: '2026-12-06T10:10:00.000Z',
        subject: 'BTC', sourceLabel: 'binance-futures-positioning',
        evidenceRefId: 'query:binance-futures-positioning:cross-asset:BTC:price-return-15m:2026-12-06T10:10:00.000Z:172'
      }],
      factHandleById: new Map([['mi-fact-1', 'f1']]),
      evidenceHandleById: new Map([['query:binance-futures-positioning:cross-asset:BTC:price-return-15m:2026-12-06T10:10:00.000Z:172', 'e172']]),
      metricName: () => '15 分钟收益',
      clock: iso => iso.slice(11, 16)
    })
    // 精度按 2026-12-13 口径：两位小数（0.1285 → 0.13）。此前写「原始精度原样给」，
    // 2026-12-15 按 Chief 定的同一口径统一：读者看到的数与图上一致，不是账本原值。
    // 「读数截至」：2026-12-09 起明写，别让模型把读数时刻当成发布时刻。
    // 证据句柄 `[eN]` 与来源名不进这一行（2026-12-13：这一行会原样出现在读者的会话里，是读者话不是账本行）。
    expect(lines).toEqual(['BTC 15 分钟收益 0.13%，读数截至 10:10'])
    // 内部字段一个都不许出现在消息里。
    for (const banned of ['factId', 'comparability', 'confidence', 'freshness', 'asOf', 'domain']) {
      expect(lines[0]).not.toContain(banned)
    }
  })

  it('keeps a funding rate that two decimals would have flattened to zero', () => {
    // 2026-12-08 真机：BTC 费率 0.000178% 被裁成「0%」，模型只能写「报 0%」。
    const lines = renderSessionSliceLines({
      facts: [{ metric: 'funding-rate-percent', value: -0.002168, unit: 'percent', observedAt: '2026-12-07T00:00:00.000Z', subject: 'BTC', evidenceRefId: 'e1' }],
      factHandleById: new Map(),
      evidenceHandleById: new Map([['e1', 'e1']]),
      metricName: () => '资金费率',
      clock: iso => iso.slice(11, 16)
    })
    // 2026-12-13 口径：绝对值 < 0.01 保留**第一位有效数字** → -0.002（不是 -0.0022，也不是 0）。
    expect(lines[0]).toContain('-0.002%')
    expect(lines[0]).not.toContain(' 0%')
  })

  /**
   * 2026-12-11 真机：16:09Z 美国盘把 CPI / 初请 / EIA 写成「往后 8 小时待公布」，
   * 而它们最晚 16:05Z 就公布完了。Q3 现在只认 `scheduled-at` **晚于本次 asOf** 的日程；
   * 一条未来日程都没有时，一条日历读数都不给——否则它只能把过期的事写成待公布。
   */
  it('gives Q3 the calendar only when at least one release is still ahead', () => {
    const upcoming = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('event-name', '2026-12-06T06:00:00.000Z', '非农'),
        scheduleFact('2026-12-06T09:30:00.000Z', '2026-12-06T08:00:00.000Z'),
        scheduleFact('2026-12-06T01:30:00.000Z', '2026-12-06T00:00:00.000Z')
      ]
    }).find(slice => slice.id === 'expectation')!
    expect(upcoming.facts.map(f => f.metric)).toContain('scheduled-at')
    expect(upcoming.facts.map(f => f.value)).toContain('非农')

    // 全部已发布：一条都不给。
    const stale = sessionOpenSlicesOf({
      asOf: '2026-12-06T16:09:00.000Z',
      facts: [
        fact('event-name', '2026-12-06T13:30:00.000Z', 'CPI 月率'),
        scheduleFact('2026-12-06T13:30:00.000Z', '2026-12-06T13:00:00.000Z'),
        scheduleFact('2026-12-06T16:05:00.000Z', '2026-12-06T16:00:00.000Z')
      ]
    }).find(slice => slice.id === 'expectation')!
    expect(stale.facts).toEqual([])
  })
})

describe('盘口五问题面（能力包自持）', () => {
  it('题面不许对读者/模型说「这一问」这类自指', () => {
    const forbidden = /这一问|本题|这一题|这一层|this question/iu
    for (const question of sessionOpenQuestions) {
      expect(question.zh, `${question.id} zh`).not.toMatch(forbidden)
      expect(question.en, `${question.id} en`).not.toMatch(forbidden)
    }
  })
})
