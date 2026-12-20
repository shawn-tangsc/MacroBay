import type { AgentFact } from '@platform/ai/analysis-run'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import {
  fact,
  observation,
  type AnalysisDomain,
  type MarketAnalysisDomainObservation
} from '@capabilities/shared-contracts'
import { FUTURES_CROWDING_FACT_METRICS, footprintDistancePercent, type FuturesCrowdingSnapshotData } from '../contracts/futuresCrowdingFacts'
import type { FundingRateHistoryResult } from '../contracts/fundingRateHistoryContracts'
import { longShortRatioPolicy } from '../contracts/longShortRatio'
import type { OpenInterestHistoryResult } from '../contracts/openInterestHistory'
import { resolvePositioningState } from '../contracts/openInterestPositioning'

/**
 * `funding` 域的领域投影：资金费率历史、永续持仓与合约拥挤度 → 分析事实与域观察。
 *
 * B1-derivatives-2 从产品上下文投影原样迁入（§4.2.1）：判据、顺序、缺口码、容错位置不变；
 * 只把 import 换成平台/能力公开入口与包内契约。
 */
export function projectFunding(result: FundingRateHistoryResult | undefined, positioning: OpenInterestHistoryResult | undefined, asOf: string, facts: AgentFact[], caveats: Set<string>, observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>): void {
  if (!result || result.state === 'unavailable') {
    observations.funding = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.funding = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
    return
  }
  const points = [...result.btc.map(point => ['BTC', point] as const), ...result.eth.map(point => ['ETH', point] as const)]
  for (const [index, [asset, point]] of points.entries()) facts.push(fact('funding', asset, 'funding-rate-percent', point.ratePercent, 'percent', 'binance-futures-positioning', point.observedAt, asOf, 'comparable', `point-${index}`))
  projectPositioning(positioning, result, asOf, facts)
  const state = points.length ? 'available' : 'empty'
  const freshness = points.length ? 'fresh' : 'missing'
  const pointCaveat = points.length ? [] : [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty]
  observations.funding = observation(state, freshness, points.length, 0, pointCaveat)
  if (!points.length) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
}

/**
 * Notional open interest, its 24-hour change and the state the two series make together.
 *
 * Three facts per asset, not a point per bucket: the series is 672 rows, the analysis needs the
 * level, the direction and the read. The identity is fixed (`latest`) so a moving number shows
 * up as `changed` in the snapshot diff instead of "everything removed, everything added" every
 * fifteen minutes.
 */
function projectPositioning(positioning: OpenInterestHistoryResult | undefined, funding: FundingRateHistoryResult, asOf: string, facts: AgentFact[]): void {
  if (!positioning || positioning.state !== 'available' || funding.state !== 'available') return
  for (const [asset, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
    const points = positioning[asset]
    const latest = points.at(-1)
    if (latest) {
      facts.push(fact('funding', subject, 'open-interest-notional-usd', latest.notionalUsd, 'USD', positioningSourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
    }
    const change = positioning.change?.[asset]
    if (latest && change?.h24Pct !== undefined) {
      facts.push(fact('funding', subject, 'open-interest-change-24h-pct', change.h24Pct, 'percent', positioningSourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
    }
    const rates = funding[asset]
    const state = resolvePositioningState({
      notionalChange24hPct: change?.h24Pct,
      fundingNowPct: rates.at(-1)?.ratePercent,
      fundingAgoPct: rates.at(-4)?.ratePercent
    })
    if (latest && state) {
      facts.push(fact('funding', subject, 'positioning-state', state, null, positioningSourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
    }
  }
}

/**
 * 合约拥挤度进快照（2026-12-07，用户拍板、架构师定条件）：**只进第 1 问、只作上下文**。
 *
 * 两条纪律写在这里，代码里不许放宽：
 * - 每条都按资产各一条（3 个比值 + 4 个最密带数 = 7 条 × 2），`identityFromEventOnly + latest`：
 *   `observedAt` 不进 factId，否则每小时换 id，change 记录会一直报「旧的删了、新的加了」。
 * - 最密带的四个数**原子产出**：band 缺就整组不出（share / distance 离开 band 没有意义）；
 *   现价缺时只不出 distance，其余三条照出，并记「位置判不了」的缺口。
 */
export function projectFuturesCrowding(input: Readonly<{
  /** 这台机器有没有配 0xRouter。没配不是错误，只是没有这项能力。 */
  configured: boolean
  /** **只读库**的快照（不现取）：过期就是缺口，不许在分析里临时补一份。 */
  snapshot?: FuturesCrowdingSnapshotData
  latestClosePrice?: Readonly<Partial<Record<'btc' | 'eth', number>>>
}>, asOf: string, facts: AgentFact[], caveats: Set<string>): void {
  if (!input.configured) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingNotConfigured)
    return
  }
  const snapshot = input.snapshot
  if (snapshot === undefined || snapshot.state === 'unavailable') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingUnavailable)
    return
  }
  let wroteAny = false
  for (const [asset, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
    const latest = snapshot.ratios?.[asset]
    if (latest !== undefined) {
      const push = (metric: string, value: number): void => {
        facts.push(fact('funding', subject, metric, value, null,
          longShortRatioPolicy.sourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
        wroteAny = true
      }
      push(FUTURES_CROWDING_FACT_METRICS.ratioTopPositions, latest.topPositions)
      push(FUTURES_CROWDING_FACT_METRICS.ratioTopAccounts, latest.topAccounts)
      push(FUTURES_CROWDING_FACT_METRICS.ratioAllAccounts, latest.allAccounts)
    }
    const densest = snapshot.footprint?.[asset]
    if (densest !== undefined) {
      const observedAt = latest?.observedAt ?? asOf
      const push = (metric: string, value: number, unit: string | null): void => {
        facts.push(fact('funding', subject, metric, value, unit, footprintSourceId, observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
        wroteAny = true
      }
      // 最密带的四个数**原子产出**：band 缺就整组不出。
      push(FUTURES_CROWDING_FACT_METRICS.footprintDensestLowUsd, densest.lowPrice, 'USD')
      push(FUTURES_CROWDING_FACT_METRICS.footprintDensestHighUsd, densest.highPrice, 'USD')
      push(FUTURES_CROWDING_FACT_METRICS.footprintDensestSharePercent, densest.sharePercent, 'percent')
      const price = input.latestClosePrice?.[asset]
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
        push(FUTURES_CROWDING_FACT_METRICS.footprintDensestDistancePct,
          footprintDistancePercent(price, densest.lowPrice, densest.highPrice), 'percent')
      } else {
        caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingPositionUnknown)
      }
    }
  }
  if (!wroteAny) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingEmpty)
}

const footprintSourceId = '0xrouter'
const positioningSourceId = 'binance-futures-positioning'
