import { describe, expect, it } from 'vitest'

import type { AgentFact } from '../../../contracts/marketAnalysisContracts'
import { FUTURES_CROWDING_FACT_METRICS } from '../../../contracts/futuresCrowdingFacts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisCaveats'
import { projectFuturesCrowding } from './marketAnalysisContextProjection'

/**
 * 合约拥挤度进分析快照（2026-12-07，用户拍板、架构师定条件）。
 *
 * 这一组钉四件事：14 条按资产各一条；最密带四条**原子产出**（band 缺就整组不出）；
 * 三个 caveat 分开（没配 / 读不到 / 确实没有）；现价缺时只不出 distance、其余照出并记缺口。
 */
const asOf = '2026-12-07T11:44:00.000Z'
const observedAt = '2026-12-07T10:00:00.000Z'

const snapshot = {
  state: 'available' as const,
  ratios: {
    btc: { observedAt, topPositions: 1.6476, topAccounts: 2.1368, allAccounts: 1.9621 },
    eth: { observedAt, topPositions: 1.7263, topAccounts: 2.3795, allAccounts: 1.6151 }
  },
  footprint: {
    btc: { lowPrice: 44_400, highPrice: 44_700, sharePercent: 12.5 },
    eth: { lowPrice: 1_400, highPrice: 1_420, sharePercent: 9.1 }
  }
}

function run(input: Parameters<typeof projectFuturesCrowding>[0]) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  projectFuturesCrowding(input, asOf, facts, caveats)
  return { facts, caveats }
}

describe('合约拥挤度进快照', () => {
  it('14 条：多空比 3×2 + 最密带 4×2，metric 名与单位照定稿', () => {
    const { facts } = run({
      configured: true, snapshot, latestClosePrice: { btc: 45_100, eth: 1_430 }
    })
    expect(facts).toHaveLength(14)
    const byMetric = (metric: string): AgentFact[] => facts.filter((fact) => fact.metric === metric)
    expect(byMetric(FUTURES_CROWDING_FACT_METRICS.ratioTopPositions)).toHaveLength(2)
    expect(byMetric(FUTURES_CROWDING_FACT_METRICS.ratioTopPositions)[0]!.unit).toBeNull()
    expect(byMetric(FUTURES_CROWDING_FACT_METRICS.footprintDensestLowUsd)[0]!.unit).toBe('USD')
    expect(byMetric(FUTURES_CROWDING_FACT_METRICS.footprintDensestSharePercent)[0]!.unit).toBe('percent')
    // identityFromEventOnly + latest：factId 里没有时刻，每小时不会换一个新 id。
    for (const fact of facts) {
      expect(fact.factId).not.toContain('2026-12-07')
      expect(fact.factId.endsWith('latest')).toBe(true)
    }
  })

  it('现价在带上方时 distance 为正，下方为负（带符号，别丢正负）', () => {
    const { facts } = run({
      configured: true, snapshot, latestClosePrice: { btc: 45_100, eth: 1_390 }
    })
    const distance = facts.filter((fact) => fact.metric === FUTURES_CROWDING_FACT_METRICS.footprintDensestDistancePct)
    const btc = distance.find((fact) => fact.subject === 'BTC')!
    const eth = distance.find((fact) => fact.subject === 'ETH')!
    expect(btc.value as number).toBeGreaterThan(0)
    expect(eth.value as number).toBeLessThan(0)
  })

  it('最密带四条原子产出：band 缺就整组不出，多空比照出', () => {
    const { facts } = run({
      configured: true,
      snapshot: { state: 'available', ratios: snapshot.ratios },
      latestClosePrice: { btc: 45_100, eth: 1_430 }
    })
    const footprintMetrics = facts.filter((fact) => fact.metric.startsWith('footprint-'))
    expect(footprintMetrics).toHaveLength(0)
    expect(facts.filter((fact) => fact.metric.startsWith('long-short-ratio-'))).toHaveLength(6)
  })

  it('现价缺：distance 不出，其余三条照出，并记「位置判不了」', () => {
    const { facts, caveats } = run({ configured: true, snapshot })
    expect(facts.filter((fact) => fact.metric === FUTURES_CROWDING_FACT_METRICS.footprintDensestDistancePct)).toHaveLength(0)
    expect(facts.filter((fact) => fact.metric === FUTURES_CROWDING_FACT_METRICS.footprintDensestLowUsd)).toHaveLength(2)
    expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingPositionUnknown)).toBe(true)
  })

  it('三个 caveat 分开：没配 / 读不到 / 确实没有', () => {
    expect(run({ configured: false }).caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingNotConfigured)).toBe(true)
    expect(run({ configured: true, snapshot: { state: 'unavailable' } }).caveats
      .has(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingUnavailable)).toBe(true)
    expect(run({ configured: true, snapshot: { state: 'empty' } }).caveats
      .has(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingEmpty)).toBe(true)
  })
})
