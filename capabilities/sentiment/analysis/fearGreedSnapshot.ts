import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot, SourceHealthFlag } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  fact,
  observation,
  safeProject,
  safeQuery,
  safeSourceHealth,
  toSourceHealthFlag,
  type AnalysisDomain,
  type MarketAnalysisDomainObservation,
  type SourceCoverageAsOf
} from '@capabilities/shared-contracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import {
  crossAssetAnalysisRanges,
  crossAssetCaveatsOf,
  projectCrossAsset,
  readCrossAssetSnapshots
} from '@capabilities/market-watch'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { projectFundingDomain, type FundingDomainQueryService } from '@capabilities/derivatives'
import { computeEtfCumulativeFlow, type CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'

import type { FearGreedSnapshotResult, OptionSkewCardSection, SentimentOptionsCardQueryInput, SentimentOptionsCardResult } from '../contracts'
import { readSentimentLegs, projectSentiment } from '../public-query/sentimentFactProjection'
import { registerSentimentQueryIpc } from '../ipc/sentimentQueryIpc'
import {
  setFearGreedSnapshotToolReader,
  setSentimentOptionsCardTimeZoneReader,
  setSentimentOptionsCardToolReader
} from '../tools/dashboardFactTools'
import { setSentimentQueryToolPort } from '../tools/sentimentQueryTools'

/**
 * 恐惧贪婪（寅虎）的分析快照装配（§4.1.14 裁定 C：能力经「本能力 + dependsOn 公开入口」取数）。
 *
 * 运行时实例由产品/平台装配在启动时经 `configureSentimentRuntime` 注入一次；没配就抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。
 *
 * 本档读到的读数按快照域来：
 * - `sentiment`：本能力公开读口（恐惧贪婪指数与期权偏斜，含背离叙事事实）；
 * - `cross-asset`：market-watch 公开读口（价格窗口）；
 * - `funding`：derivatives 公开读口（资金费率与持仓）；
 * - `capital`：funds-ledger 公开读口（稳定币与 ETF 净流）。
 *
 * 宏观域本档不读；`news-sentiment` 由舆情能力侧的分析窗口追加，而舆情能力依赖本能力（不能反向
 * import），故不在本文件直接取数。这两项在快照里保留为未读域，不伪造读数。
 */

export type SentimentReadPorts = Readonly<{
  queryFearGreedSnapshot: (input: Readonly<{ asOf: string }>) => Promise<FearGreedSnapshotResult>
  querySentimentOptionsCard?: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
  queryCrossAssetSnapshot: (input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>) => Promise<CrossAssetSnapshot | undefined>
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  funding: FundingDomainQueryService
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
  /** 来源健康读口（站点级，由装配注入）；缺省时按产品口径记 `source-health-unavailable` 缺口。 */
  querySourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{
    sourceHealth: readonly SourceHealthFlag[]
    evidenceRefs: readonly AgentEvidenceRef[]
  }> | undefined>
}>

export type SentimentRuntimePorts = Readonly<{
  now: CapabilityRuntimePorts['now']
  readPorts: CapabilityRuntimePorts['readPorts']
  /** 平台统一端口：装配传入时按 manifest ipc 通道自注册本能力 IPC（测试/过渡可省）。 */
  productId?: CapabilityRuntimePorts['productId']
  ipc?: CapabilityRuntimePorts['ipc']
  /**
   * 快照 id 生成器：统一 `CapabilityRuntimePorts` 暂未带该字段（归 Agent 框架/平台补）。
   * 缺省用 `mi-es-${randomUUID()}`，测试可注入固定值。
   */
  idFactory?: () => string
  /** 读者显示时区：情绪/期权合并卡未显式传 timeZone 时用它。 */
  getTimeZone?: CapabilityRuntimePorts['getTimeZone']
}>

type ConfiguredSentimentRuntime = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: SentimentReadPorts
}>

const SENTIMENT_ANALYSIS_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'

type SentimentOwnReadPort = Readonly<{
  queryFearGreedSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<FearGreedSnapshotResult>
  querySentimentOptionsCard?: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
}>
type MarketWatchReadPort = Readonly<{
  queryCrossAssetSnapshot?: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
}>
type FundsLedgerReadPort = Readonly<{
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>
type DerivativesReadPort = Readonly<{ funding: FundingDomainQueryService }>
type SourceHealthEvidenceRef = Readonly<{
  evidenceRefId: string
  sourceId: string
  itemId?: string
  occurredAt?: string
  publishedAt?: string
  detectedAt?: string
  computedAt?: string
  visibleAt: string
  excerptHash?: string
  sourceUrl?: string
}>
type SourceHealthReadResult = Readonly<{
  data: Readonly<{ sources: readonly SourceCoverageAsOf[] }>
  evidenceRefs: readonly SourceHealthEvidenceRef[]
}>
type SourceHealthReadPort = Readonly<{
  getSourceHealth: (input: Readonly<{ asOf: string }>) => Promise<SourceHealthReadResult>
}>

/** 统一端口下的跨能力读法：每次调用时 `readPorts.get(...)` 取，不静态 import 别的能力。 */
function unifiedReads(readPorts: CapabilityRuntimePorts['readPorts']): SentimentReadPorts {
  const marketWatch = (): MarketWatchReadPort | undefined => readPorts.get<MarketWatchReadPort>('market-watch')
  const funding = (): FundingDomainQueryService | undefined => readPorts.get<DerivativesReadPort>('derivatives')?.funding
  const intelligence = (): SourceHealthReadPort | undefined => readPorts.get<SourceHealthReadPort>('intelligence')
  return {
    queryFearGreedSnapshot: async (input) => {
      const read = readPorts.get<SentimentOwnReadPort>('sentiment')?.queryFearGreedSnapshot
      if (read === undefined) return { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }
      return read(input)
    },
    querySentimentOptionsCard: async (input) => {
      const read = readPorts.get<SentimentOwnReadPort>('sentiment')?.querySentimentOptionsCard
      if (read === undefined) throw new Error('sentiment-read-port-missing')
      return read(input)
    },
    queryCrossAssetSnapshot: async (input) => marketWatch()?.queryCrossAssetSnapshot?.(input),
    queryMarketDivergence: async (input) => {
      const read = marketWatch()?.queryMarketDivergence
      if (read === undefined) throw new Error('market-watch-read-port-missing')
      return read(input)
    },
    funding: {
      queryFundingRateHistory: async (input) => funding()?.queryFundingRateHistory(input) ??
        { state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' },
      queryOpenInterestHistory: async (input) => funding()?.queryOpenInterestHistory(input) ??
        { state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' },
      hasFuturesCrowding: () => funding()?.hasFuturesCrowding?.() ?? false,
      queryFuturesCrowdingSnapshot: async (input) => {
        const read = funding()?.queryFuturesCrowdingSnapshot
        if (read === undefined) throw new Error('derivatives-read-port-missing')
        return read(input)
      }
    },
    queryCapitalConditionsSnapshot: async (input) => {
      const read = readPorts.get<FundsLedgerReadPort>('funds-ledger')?.queryCapitalConditionsSnapshot
      if (read === undefined) return { state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' }
      return read(input)
    },
    querySourceHealth: async (input) => {
      const source = intelligence()
      if (source === undefined) return undefined
      const result = await safeSourceHealth(source, input.asOf)
      if (result === undefined) return undefined
      return {
        sourceHealth: result.data.sources.map(entry => toSourceHealthFlag(entry, input.asOf)),
        evidenceRefs: result.evidenceRefs.map(ref => ({
          evidenceRefId: ref.evidenceRefId,
          sourceId: ref.sourceId,
          sourceLabel: ref.sourceId,
          itemId: ref.itemId ?? null,
          occurredAt: ref.occurredAt ?? null,
          publishedAt: ref.publishedAt ?? null,
          detectedAt: ref.detectedAt ?? null,
          computedAt: ref.computedAt ?? null,
          visibleAt: ref.visibleAt,
          excerptHash: ref.excerptHash ?? '',
          ...(ref.sourceUrl ? { sourceUrl: ref.sourceUrl } : {})
        }))
      }
    }
  }
}

let configuredRuntime: ConfiguredSentimentRuntime | undefined

/** 平台装配在启动时调用一次（只收统一 `CapabilityRuntimePorts`）；传 `undefined` 只供用例清理。 */
export function configureSentimentRuntime(ports: SentimentRuntimePorts | undefined): void {
  if (ports === undefined) {
    configuredRuntime = undefined
    setFearGreedSnapshotToolReader(undefined)
    setSentimentOptionsCardToolReader(undefined)
    setSentimentOptionsCardTimeZoneReader(undefined)
    setSentimentQueryToolPort(undefined)
    return
  }
  const reads = unifiedReads(ports.readPorts)
  configuredRuntime = {
    now: ports.now,
    idFactory: ports.idFactory ?? (() => `mi-es-${globalThis.crypto.randomUUID()}`),
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: SENTIMENT_ANALYSIS_POLICY_VERSION,
    reads
  }
  // 工具与快照共用同一份能力读口；未显式传 timeZone 时用平台注入的读者时区。
  setFearGreedSnapshotToolReader(input => reads.queryFearGreedSnapshot(input as Readonly<{ asOf: string }>))
  setSentimentOptionsCardToolReader(input => reads.querySentimentOptionsCard!(input as SentimentOptionsCardQueryInput))
  setSentimentOptionsCardTimeZoneReader(ports.getTimeZone)
  const intelligence = ports.readPorts.get<Readonly<{
    querySentimentSnapshot?: (input: unknown) => Promise<unknown>
    querySentimentSeries?: (input: unknown) => Promise<unknown>
  }>>('intelligence')
  if (intelligence?.querySentimentSnapshot !== undefined && intelligence.querySentimentSeries !== undefined) {
    setSentimentQueryToolPort({
      querySentimentSnapshot: input => intelligence.querySentimentSnapshot!(input),
      querySentimentSeries: input => intelligence.querySentimentSeries!(input)
    })
  } else {
    setSentimentQueryToolPort(undefined)
  }
  if (ports.productId !== undefined && ports.ipc !== undefined) {
    registerSentimentQueryIpc(ports.productId, ports.ipc.register, () => ({
      queryFearGreedSnapshot: (input) => reads.queryFearGreedSnapshot(input),
      querySentimentOptionsCard: (input) => reads.querySentimentOptionsCard!(input)
    }))
  }
}

export function sentimentRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

/** 本档快照事实涉及的域（macro 不读；其余按产品通用上下文的域顺序）。 */
const PANEL_DOMAINS: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])

const ETF_ROWS_PER_ASSET = 5
const ETF_CUMULATIVE_WINDOWS = Object.freeze([3, 5, 20] as const)

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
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
  const caveat = result.etf.state === 'unavailable' ? 'etf-unavailable' : undefined
  if (caveat) caveats.add(caveat)
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat ? [caveat] : [])
}

export async function buildFearGreedSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const eventGroupId = input.run.eventGroupId
  const reads = runtime.reads
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: RuntimeObservations = {}

  // 架构师口径：舆情能力依赖本能力（不能反向 import），macro 本档不读 —— 两域如实标为未读。
  observations.macro = observation('missing', 'missing', 0, 0, ['domain-not-requested'])

  const divergence = reads.queryMarketDivergence === undefined
    ? undefined
    : await safeQuery(() => reads.queryMarketDivergence!({ asOf }))

  // 1) 资本域（funds-ledger）：稳定币与 ETF 净流。
  const capital = await safeQuery(() => reads.queryCapitalConditionsSnapshot({ asOf }))
  safeProject(
    () => projectCapitalFacts(capital, divergence, asOf, facts, caveats, observations),
    observations, 'capital', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
  )

  // 2) 情绪域（本能力）：恐惧贪婪指数、期权偏斜与背离叙事事实。
  const legs = await readSentimentLegs(reads, asOf, safeQuery)
  safeProject(
    () => projectSentiment(legs.index, legs.indexSeries, legs.skew as OptionSkewCardSection | undefined, asOf, facts, caveats, observations, {
      fact: (domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options) =>
        fact(domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options),
      pushDivergenceFacts: () => pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price']),
      observation: (queryState, freshness, factCount, evidenceCount, observationCaveats) =>
        observation(queryState, freshness, factCount, evidenceCount, observationCaveats),
      caveats: MARKET_ANALYSIS_CONTEXT_CAVEATS
    }),
    observations, 'sentiment', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
  )

  // 3) 资金费率与持仓（derivatives 公开入口）。
  await projectFundingDomain({ queryService: reads.funding, asOf, facts, caveats, observations })

  // 4) 跨资产价格窗口（market-watch 公开入口）。
  const read = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  safeProject(
    () => projectCrossAsset(read.snapshots, asOf, facts, caveats, observations),
    observations, 'cross-asset', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
  )
  crossAssetCaveatsOf({
    caveats,
    snapshots: [...read.snapshots.values()],
    asOf,
    failure: read.failure,
    log: () => undefined
  })

  const health = reads.querySourceHealth === undefined
    ? undefined
    : await safeQuery(() => reads.querySourceHealth!({ asOf }))
  const sourceHealth = health?.sourceHealth ?? []
  if (health === undefined) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.sourceHealthUnavailable)
  } else {
    for (const ref of health.evidenceRefs) {
      if (!evidenceRefs.has(ref.evidenceRefId)) evidenceRefs.set(ref.evidenceRefId, ref)
    }
  }

  attachQueryEvidence(facts, evidenceRefs, asOf)
  for (const domain of PANEL_DOMAINS) {
    const state = observations[domain]
    if (state === undefined) {
      caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
      continue
    }
    for (const caveat of state.caveats) {
      if (caveat !== 'query-not-run' && caveat !== 'domain-not-requested') caveats.add(caveat)
    }
  }
  const missingDomains = PANEL_DOMAINS.filter(domain => observations[domain]?.queryState !== 'available').sort()

  const context = {
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    asOf,
    dataCutoff: asOf,
    facts: [...facts].sort((left, right) => left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)),
    missingDomains,
    caveats: [...caveats].sort(),
    evidenceRefs: [...evidenceRefs.values()].sort((left, right) => left.evidenceRefId.localeCompare(right.evidenceRefId))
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
