import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  type AnalysisDomain
} from '@capabilities/briefing/browser'
import { fact, observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { computeEtfCumulativeFlow, type CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'

/**
 * 新闻快照上下文里的资金面投影与证据附着（产品 `marketAnalysisContextProjection` 同口径）。
 *
 * 为什么这几段在 intelligence：产品上下文里它们与其它域投影同处一个文件，能力不能 import
 * 产品；等这些公共投影下沉到各自依赖能力的公开入口后改引。行为（事实身份、指标名、缺口码、
 * 证据引用 id 里的下标）与产品逐字段一致，由 golden 快照用例钉住。
 */

export type NewsSnapshotObservations = Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>

/** 与产品 `marketAnalysisContextSupport` 同一套证据哈希（FNV-1a 32 位）。 */
export function hashEvidenceIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function attachQueryEvidence(
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  asOf: string
): void {
  for (let index = 0; index < facts.length; index += 1) {
    const entry = facts[index]
    if (!entry || entry.evidenceRefId) continue
    const evidenceRefId = `query:${entry.sourceId}:${entry.domain}:${entry.subject}:${entry.metric}:${entry.observedAt ?? asOf}:${index}`
    const excerptHash = `query-${hashEvidenceIdentity({
      sourceId: entry.sourceId, subject: entry.subject, metric: entry.metric,
      observedAt: entry.observedAt, value: entry.value
    })}`
    facts[index] = { ...entry, evidenceRefId }
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId,
        sourceId: entry.sourceId,
        sourceLabel: entry.sourceLabel,
        itemId: null,
        occurredAt: entry.observedAt,
        publishedAt: entry.observedAt,
        detectedAt: entry.observedAt,
        computedAt: asOf,
        visibleAt: asOf,
        excerptHash,
        ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
      })
    }
  }
}

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
}

/** 与产品 `pushDivergenceFacts` 同形：每个背离对在定义其窗口的那条腿的域里出一条事实。 */
export function pushDivergenceFacts(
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

const CAPITAL_ETF_WINDOWS = Object.freeze([3, 5, 20] as const)
const CAPITAL_ETF_DAILY_ROWS = 5

export function projectCapital(
  result: CapitalConditionsSnapshotResult | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  caveats: Set<string>,
  observations: NewsSnapshotObservations
): void {
  if (!result || result.state === 'unavailable') {
    observations.capital = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.capital = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
    return
  }
  const core = result.coreStablecoins
  const rows: ReadonlyArray<readonly [string, string, number, string]> = [
    ['stablecoins', 'current-usd', core.currentUsd, 'USD'],
    ...([['1d', core.change1dUsd], ['7d', core.change7dUsd], ['30d', core.change30dUsd]] as const)
      .flatMap(([window, value]) => value === undefined ? [] : [['stablecoins', `change-${window}-usd`, value, 'USD'] as const])]
  for (const [subject, metric, value, unit] of rows) {
    facts.push(fact('capital', subject, metric, value, unit, 'defillama-stablecoins', core.observedAt, asOf, 'comparable'))
  }
  let etfFactCount = 0
  if (result.etf.state === 'available') {
    for (const asset of [result.etf.btc, result.etf.eth]) {
      for (const row of asset.rows.slice(-CAPITAL_ETF_DAILY_ROWS)) {
        facts.push(fact('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD', result.etf.sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
        etfFactCount += 1
      }
      const windows = computeEtfCumulativeFlow(asset.rows, CAPITAL_ETF_WINDOWS)
      const newest = asset.rows.at(-1)
      if (windows === undefined || newest === undefined) continue
      for (const window of windows) {
        if (!window.complete) continue
        facts.push(fact('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD', result.etf.sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
        etfFactCount += 1
      }
    }
  }
  const caveat = result.etf.state === 'unavailable' ? 'etf-unavailable' : undefined
  if (caveat) caveats.add(caveat)
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat ? [caveat] : [])
}
