import {
  fact,
  observation,
  type AnalysisDomain,
  type MarketAnalysisDomainObservation
} from '@capabilities/shared-contracts'
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'

import { computeEtfCumulativeFlow } from '../contracts/etfFlows'
import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'

/**
 * 资金面域的分析上下文投影：稳定币水平/变化、ETF 日净流与 3/5/20 日累计，以及落在本域的
 * `liquidity-leverage` / `flows-price` 背离事实。
 *
 * 从产品 `marketAnalysisContextProjection.ts` 搬到本包（B1/public-query 随能力走）；产品侧
 * `buildMarketAnalysisContext` 改从 `@capabilities/funds-ledger` 取。事实形状、指标名、缺口码
 * 与排序口径与搬迁前一致；`fact` / `observation` 取共享只读语义。
 */

/**
 * How many daily ETF flow rows one asset contributes to the analysis snapshot.
 *
 * The long window is carried by the cumulative facts (the 3- and 20-trading-day totals); the daily
 * rows only carry the recent rhythm, which is why five is enough and why the number is not tied to
 * how many rows the panel draws. A panel view change must not silently rewrite what the model reads,
 * so the two numbers are given two names: the snapshot query keeps its own row cap.
 */
export const analysisRowsPerAsset = 5

/**
 * 分析快照要的累计窗口：3 日看突变（ETF 这条腿的加速度），5 日 / 20 日看趋势。
 *
 * **故意不与面板共用** `etfFlowPolicy.cumulativeWindows`（`[5, 20]`）。面板多一格是读者可见变化，
 * 要走产品与界面点头；模型多一条事实不是。两个数字各取一个名字，理由同 `analysisRowsPerAsset`：
 * 「面板怎么画」不许悄悄改写「模型读到什么」。
 */
export const analysisEtfCumulativeWindows = Object.freeze([3, 5, 20] as const)

const CAPITAL_CAVEATS = Object.freeze({
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  etfUnavailable: 'etf-unavailable'
})

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter'
}

function projectEtfDailyFlows(
  asset: { asset: 'BTC' | 'ETH'; rows: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt: string }>[] },
  sourceId: string,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[]
): number {
  const rows = asset.rows.slice(-analysisRowsPerAsset)
  for (const row of rows) {
    facts.push(fact('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD', sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
  }
  return rows.length
}

/**
 * The cumulative windows are what carry the long view now that the daily rows are capped: a model
 * cannot total twenty daily rows it was never handed.
 *
 * Only a complete window becomes a fact. A five-day total summed over two days is a different
 * number wearing the same name, so it is not published at all — absence is the honest answer, and
 * the model is not asked to notice that `coveredDays` fell short.
 */
function projectEtfCumulativeFlows(
  asset: { asset: 'BTC' | 'ETH'; rows: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt: string }>[] },
  sourceId: string,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[]
): number {
  const windows = computeEtfCumulativeFlow(asset.rows, analysisEtfCumulativeWindows)
  const newest = asset.rows.at(-1)
  if (!windows || !newest) return 0
  let projected = 0
  for (const window of windows) {
    if (!window.complete) continue
    facts.push(fact('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD', sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
    projected += 1
  }
  return projected
}

/**
 * One fact per diverging pair, in the domain of the leg that defines its window.
 *
 * The value is the pair's direction (`bearish` / `bullish` / `unpriced`), not a number: the two
 * readings that produced it are already facts of their own, and the new information is that they
 * point opposite ways. `identityFromEventOnly` keeps a re-run of the same day from reading as a
 * new fact each time.
 */
function pushDivergenceFacts(
  domain: AnalysisDomain,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  pairs: readonly string[]
): number {
  if (!divergence || divergence.state !== 'available') return 0
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null, 'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null, divergenceAnchorSource[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

export function projectCapital(
  result: CapitalConditionsSnapshotResult | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  if (!result || result.state === 'unavailable') {
    observations.capital = observation('unavailable', 'unavailable', 0, 0, [CAPITAL_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.capital = observation('empty', 'missing', 0, 0, [CAPITAL_CAVEATS.queryEmpty])
    return
  }
  // 窗口不足的字段缺席 → 不产生这条事实，Analyst 看到的是「没有」，不是 0。
  const core = result.coreStablecoins
  const rows: ReadonlyArray<readonly [string, string, number, string]> = [
    ['stablecoins', 'current-usd', core.currentUsd, 'USD'],
    ...([['1d', core.change1dUsd], ['7d', core.change7dUsd], ['30d', core.change30dUsd]] as const)
      .flatMap(([window, value]) => value === undefined ? [] : [['stablecoins', `change-${window}-usd`, value, 'USD'] as const])]
  for (const [subject, metric, value, unit] of rows) {
    facts.push(fact('capital', subject, metric, value, unit, 'defillama-stablecoins', result.coreStablecoins.observedAt, asOf, 'comparable'))
  }
  const etfFactCount = result.etf.state === 'available'
    ? projectEtfDailyFlows(result.etf.btc, result.etf.sourceId, asOf, facts) + projectEtfDailyFlows(result.etf.eth, result.etf.sourceId, asOf, facts)
      + projectEtfCumulativeFlows(result.etf.btc, result.etf.sourceId, asOf, facts) + projectEtfCumulativeFlows(result.etf.eth, result.etf.sourceId, asOf, facts)
    : 0
  const caveat = result.etf.state === 'unavailable' ? CAPITAL_CAVEATS.etfUnavailable : undefined
  if (caveat !== undefined) caveats.add(caveat)
  // A divergence is a combination of legs that are already facts. It enters the domain of its
  // slowest leg, so the card and the model look the same sentence up in the same place.
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat === undefined ? [] : [caveat])
}
