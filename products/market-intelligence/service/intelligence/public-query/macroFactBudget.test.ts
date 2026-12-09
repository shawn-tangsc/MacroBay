import { describe, expect, it } from 'vitest'

import type { AgentFact } from '../../../contracts/marketAnalysisContracts'
import { applyMacroFactCap } from './macroFactBudget'

function fact(index: number, sourceId = 'macro-calendar-bls-values', domain: AgentFact['domain'] = 'macro', observedAt?: string): AgentFact {
  return {
    factId: `fact-${sourceId}-${index}`, domain, subject: 'cpi', metric: 'actual', value: index, unit: 'percent',
    sourceId, sourceLabel: sourceId, observedAt: observedAt ?? `2026-09-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
    asOf: '2026-09-30T00:00:00.000Z', freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: null
  }
}

describe('macro fact budget', () => {
  it('leaves a month under the ceiling untouched', () => {
    const facts = [fact(1), fact(2)]
    const result = applyMacroFactCap(facts, 90)
    expect(result.truncated).toBe(false)
    expect(result.facts).toEqual(facts)
  })

  it('keeps every policy fact even when a busy month is newer', () => {
    const policy = Array.from({ length: 7 }, (_, index) => fact(index, 'policy-path-market'))
    const month = Array.from({ length: 95 }, (_, index) => fact(index + 10))
    const result = applyMacroFactCap([...month, ...policy], 90)

    expect(result.truncated).toBe(true)
    expect(result.facts.filter(item => item.domain === 'macro')).toHaveLength(90)
    expect(result.facts.filter(item => item.sourceId === 'policy-path-market')).toHaveLength(7)
  })

  it('keeps non-macro facts while it trims the macro share', () => {
    const month = Array.from({ length: 95 }, (_, index) => fact(index))
    const capital = fact(1, 'defillama-stablecoins', 'capital')
    const result = applyMacroFactCap([...month, capital], 90)

    expect(result.facts).toContain(capital)
  })
})

/**
 * 线上真实形状的复现（2026-12-07 冻结快照：宏观 90 条 = 83 条日历 + 7 条政策，利率一条没有）。
 *
 * 日历行的 `observedAt` 是**采集时刻**，所以永远最新；利率是交易日收盘（更旧）。按「谁最新谁留下」
 * 裁到 90 条时，日历能把宏观额度填满，把利率、美元与黄金整块挤出去——那一档快照里 Q2 因此为空。
 */
function sortedNewestFirst(facts: readonly AgentFact[]): readonly AgentFact[] {
  return [...facts].sort((left, right) => (right.observedAt ?? '').localeCompare(left.observedAt ?? ''))
}

describe('fixed blocks survive a busy calendar month', () => {
  const calendar = Array.from({ length: 83 }, (_, index) =>
    fact(index, 'macro-calendar-narwhal-economic-data', 'macro', '2026-12-07T02:28:27.587Z'))
  const rates = ['us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
    'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation']
    .map((metric, index) => ({ ...fact(index, 'fred-rates-liquidity', 'macro', '2026-12-03T00:00:00.000Z'), metric }))
  const market = ['dollar-index-level', 'gold-price-usd-oz', 'dollar-index-return-24h']
    .map((metric, index) => ({ ...fact(index, 'twelve-data-market', 'macro', '2026-12-07T02:15:00.000Z'), metric }))
  const policy = Array.from({ length: 7 }, (_, index) => fact(index, 'policy-path-market', 'macro', '2026-09-16T00:00:00.000Z'))

  it('keeps every rate and dollar/gold fact even though the calendar is newest', () => {
    const result = applyMacroFactCap(sortedNewestFirst([...calendar, ...rates, ...market, ...policy]), 90)
    const kept = result.facts.filter(item => item.domain === 'macro')
    const bySource = (sourceId: string): string[] => kept.filter(item => item.sourceId === sourceId).map(item => item.metric)

    expect(result.truncated).toBe(true)
    expect(kept).toHaveLength(90)
    // 三个固定块一个不少：利率、美元黄金、政策路径。
    expect(bySource('fred-rates-liquidity')).toEqual(rates.map(item => item.metric))
    expect(bySource('twelve-data-market')).toEqual(market.map(item => item.metric))
    expect(bySource('policy-path-market')).toHaveLength(7)
    // 日历只拿剩下的额度，不是全部——但它也没有被整块挤掉。
    expect(bySource('macro-calendar-narwhal-economic-data')).toHaveLength(90 - rates.length - market.length - 7)
  })

  it('未登记的源仍然按最新优先裁：保护名单只保住那三块', () => {
    // 反向：把同一批日历换成「利率一条都没读到」的情形——保护名单里没有可保的，结果就是最新的 90 条。
    const result = applyMacroFactCap(sortedNewestFirst([...calendar, ...policy]), 90)
    const kept = result.facts.filter(item => item.domain === 'macro')
    expect(kept).toHaveLength(90)
    expect(kept.some(item => item.sourceId === 'fred-rates-liquidity')).toBe(false)
    expect(kept.filter(item => item.sourceId === 'policy-path-market')).toHaveLength(7)
  })
})

/**
 * 一场事件的几条事实必须整组留（2026-12-09 真库）：07:26 那档快照宏观正好 90 条，
 * 16 条 `event-name` 与 16 条 `lifecycle-state` 都在，`scheduled-at` 只剩 4 条、`scheduled-date`
 * 一条不剩——同一场事件的 `observedAt` 完全相同，并列时按 `factId` 字典序切，名字留下、时刻被切掉，
 * 模型只能说「没拿到发布时刻」。
 */
describe('按事件整组裁剪', () => {
  const event = (index: number, metric: string, observedAt = '2026-12-09T07:22:42.657Z') => ({
    ...fact(index, 'macro-calendar-narwhal-economic-data', 'macro', observedAt),
    // 一场事件一条证据：同组的证据引用相同、factId 不同（正是被切开的那一维）。
    evidenceRefId: `macro-calendar:src:event-${Math.floor(index / 4)}`,
    factId: `mi-fact-macro-economic-indicator-${metric}-event-${Math.floor(index / 4)}`,
    metric
  })

  it('额度只够一部分时，留下的是「整场」，不是「每场的名字」', () => {
    // 每场 4 条：event-name / lifecycle-state / scheduled-at / scheduled-date；共 30 场 = 120 条。
    const metrics = ['scheduled-at', 'scheduled-date', 'event-name', 'lifecycle-state']
    const facts = Array.from({ length: 120 }, (_, index) => event(index, metrics[index % 4]!))
    const result = applyMacroFactCap(facts, 90)
    const kept = result.facts.filter(item => item.domain === 'macro')
    expect(kept).toHaveLength(88) // 22 场整组（22×4），不是 90 条被切碎

    // 每一场要么四条都在、要么一条都没有。
    const byEvent = new Map<string, string[]>()
    for (const item of kept) {
      const key = item.evidenceRefId!
      byEvent.set(key, [...(byEvent.get(key) ?? []), item.metric])
    }
    for (const group of byEvent.values()) expect(group.sort()).toEqual([...metrics].sort())
  })
})
