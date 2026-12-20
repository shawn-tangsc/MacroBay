import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot, SourceHealthFlag } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import {
  fact,
  observation,
  safeProject,
  safeQuery,
  type AnalysisDomain,
  type MarketAnalysisDomainObservation
} from '@capabilities/shared-contracts'
import {
  crossAssetAnalysisRanges,
  crossAssetCaveatsOf,
  projectCrossAsset,
  readCrossAssetSnapshots
} from '@capabilities/market-watch'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { computeEtfCumulativeFlow } from '../contracts/etfFlows'
import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'

/**
 * 资金面（未羊）的分析快照装配（§4.1.14 裁定 C：能力经「本能力 + dependsOn 公开入口」取数）。
 *
 * 运行时实例由产品/平台装配在启动时经 `configureFundsLedgerRuntime` 注入一次；没配就抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。
 *
 * 本档读到的读数按快照域来：
 * - `capital`：本能力公开读口（稳定币总量与 1/7/30 日、ETF 日净流与 3/5/20 日累计）；
 *   背离组合的 `liquidity-leverage` / `flows-price` 两条事实也落在这个域（与产品上下文一致）；
 * - `cross-asset`：market-watch 公开读口（价格收益窗口与相对强弱），资金面第三问要读；
 * - `macro` / `sentiment` / `funding` 不是资金面档题的读数来源（反向依赖或本档不读），
 *   如实写进 missingDomains，不伪造读数。
 */

export type CapitalSnapshotReadPorts = Readonly<{
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  /** 来源健康读口（站点级，由装配注入）；缺省时按产品口径记 `source-health-unavailable` 缺口。 */
  querySourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{
    sourceHealth: readonly SourceHealthFlag[]
    evidenceRefs: readonly AgentEvidenceRef[]
  }> | undefined>
}>

export type FundsLedgerRuntimePorts = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: CapitalSnapshotReadPorts
}>

let configuredRuntime: FundsLedgerRuntimePorts | undefined

/** 产品/平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureFundsLedgerRuntime(ports: FundsLedgerRuntimePorts | undefined): void {
  configuredRuntime = ports
}

export function fundsLedgerRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

/** 与产品快照 caveat 闭集同名的资金面缺口码（能力不反向 import briefing）。 */
const CAPITAL_CAVEATS = Object.freeze({
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  etfUnavailable: 'etf-unavailable',
  sourceHealthUnavailable: 'source-health-unavailable'
})

/** 与产品矩阵同序：missingDomains 按这个顺序给，facts 排序也按这个域序。 */
const PANEL_DOMAINS: readonly AnalysisDomain[] = Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset'])
const FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])

const ETF_ROWS_PER_ASSET = 5
const ETF_CUMULATIVE_WINDOWS = Object.freeze([3, 5, 20] as const)

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter'
}

type RuntimeObservations = Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>

function hashIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 与产品快照同一套查询证据身份（查询事实缺一证时补一条证据引用）。 */
function attachQueryEvidence(facts: AgentFact<AnalysisDomain>[], evidenceRefs: Map<string, AgentEvidenceRef>, asOf: string): void {
  for (let index = 0; index < facts.length; index += 1) {
    const entry = facts[index]
    if (!entry || entry.evidenceRefId) continue
    const evidenceRefId = `query:${entry.sourceId}:${entry.domain}:${entry.subject}:${entry.metric}:${entry.observedAt ?? asOf}:${index}`
    const excerptHash = `query-${hashIdentity({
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

/** 与产品同一套背离事实投影：每对背离一条事实，落在它归属的域里。 */
function pushDivergenceFacts(
  domain: AnalysisDomain,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  pairs: readonly string[]
): number {
  if (!divergence || divergence.state !== 'available') return 0
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null,
      'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null,
      divergenceAnchorSource[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

function projectCapitalFacts(
  result: CapitalConditionsSnapshotResult | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  caveats: Set<string>,
  observations: RuntimeObservations
): void {
  if (!result || result.state === 'unavailable') {
    observations.capital = observation('unavailable', 'unavailable', 0, 0, [CAPITAL_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.capital = observation('empty', 'missing', 0, 0, [CAPITAL_CAVEATS.queryEmpty])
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
      for (const row of asset.rows.slice(-ETF_ROWS_PER_ASSET)) {
        facts.push(fact('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD',
          result.etf.sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
        etfFactCount += 1
      }
      const windows = computeEtfCumulativeFlow(asset.rows, ETF_CUMULATIVE_WINDOWS)
      const newest = asset.rows.at(-1)
      if (windows === undefined || newest === undefined) continue
      for (const window of windows) {
        if (!window.complete) continue
        facts.push(fact('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD',
          result.etf.sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
        etfFactCount += 1
      }
    }
  }
  const caveat = result.etf.state === 'unavailable' ? CAPITAL_CAVEATS.etfUnavailable : undefined
  if (caveat !== undefined) caveats.add(caveat)
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat === undefined ? [] : [caveat])
}

function sortFacts(facts: readonly AgentFact<AnalysisDomain>[]): readonly AgentFact<AnalysisDomain>[] {
  return [...facts].sort((left, right) =>
    FACT_DOMAIN_ORDER.indexOf(left.domain) - FACT_DOMAIN_ORDER.indexOf(right.domain)
    || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
    || left.factId.localeCompare(right.factId))
}

export async function buildCapitalSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const eventGroupId = input.run.eventGroupId
  const reads = runtime.reads
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: RuntimeObservations = {}

  // 1) 资金域（本能力读口）：稳定币与 ETF 净流；背离事实同落在这里（与产品上下文一致）。
  const divergence = reads.queryMarketDivergence === undefined
    ? undefined
    : await safeQuery(() => reads.queryMarketDivergence!({ asOf }))
  const capital = await safeQuery(() => reads.queryCapitalConditionsSnapshot({ asOf }))
  safeProject(
    () => projectCapitalFacts(capital, divergence, asOf, facts, caveats, observations),
    observations, 'capital', CAPITAL_CAVEATS.queryUnavailable
  )

  // 2) 跨资产价格窗口（market-watch 公开入口），资金面第三问的背离判据要读。
  const read = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  safeProject(
    () => projectCrossAsset(read.snapshots, asOf, facts, caveats, observations),
    observations, 'cross-asset', CAPITAL_CAVEATS.queryUnavailable
  )
  crossAssetCaveatsOf({
    caveats,
    snapshots: [...read.snapshots.values()],
    asOf,
    failure: reads.getCrossAssetQueryFailure?.() ?? read.failure,
    log: () => undefined
  })

  const health = reads.querySourceHealth === undefined
    ? undefined
    : await safeQuery(() => reads.querySourceHealth!({ asOf }))
  const sourceHealth = health?.sourceHealth ?? []
  if (health === undefined) {
    caveats.add(CAPITAL_CAVEATS.sourceHealthUnavailable)
  } else {
    for (const ref of health.evidenceRefs) {
      if (!evidenceRefs.has(ref.evidenceRefId)) evidenceRefs.set(ref.evidenceRefId, ref)
    }
  }

  attachQueryEvidence(facts, evidenceRefs, asOf)
  for (const domain of PANEL_DOMAINS) {
    const state = observations[domain]
    if (state === undefined) {
      caveats.add(CAPITAL_CAVEATS.queryUnavailable)
      continue
    }
    for (const caveat of state.caveats) {
      if (caveat !== 'query-not-run' && caveat !== 'domain-not-requested') caveats.add(caveat)
    }
  }
  const missingDomains = PANEL_DOMAINS.filter(domain => observations[domain]?.queryState !== 'available')

  const context = {
    profileId: 'crypto-market-analysis-v1',
    asOf,
    dataCutoff: asOf,
    facts: sortFacts(facts),
    missingDomains,
    caveats: [...caveats].sort(),
    evidenceRefs: [...evidenceRefs.values()]
  }
  const prepared = await prepareSnapshot({
    listSnapshots: () => [],
    readItems: () => [],
    buildContext: async () => context,
    enrichEventEvidence: async value => value,
    enrichNewsSentiment: async value => value,
    enrichTriggeredNews: async value => ({ context: value })
  }, { eventGroupId, asOf })
  if ('state' in prepared) throw new Error(prepared.errorCode)

  return Object.freeze({
    id: runtime.idFactory(),
    schemaVersion: runtime.schemaVersion,
    eventGroupId,
    asOf: prepared.context.asOf,
    dataCutoff: prepared.context.dataCutoff,
    snapshotHash: prepared.snapshotHash,
    profileId: prepared.context.profileId,
    facts: prepared.context.facts,
    missingDomains: prepared.context.missingDomains,
    caveats: prepared.context.caveats,
    evidenceRefs: prepared.context.evidenceRefs,
    sourceHealth: [...sourceHealth],
    createdAt: runtime.now(),
    policyVersion: runtime.policyVersion
  })
}

/** 这份快照的事实域（与产品矩阵同序）；读数归属见 `capitalSnapshotReadCapabilities`。 */
export const capitalSnapshotDomains: readonly string[] = Object.freeze([...PANEL_DOMAINS])

/** 这份快照至少应覆盖的读数能力（供装配核对 dependsOn 与读口一致）。 */
export const capitalSnapshotReadCapabilities: readonly string[] = Object.freeze(['funds-ledger', 'market-watch'])
