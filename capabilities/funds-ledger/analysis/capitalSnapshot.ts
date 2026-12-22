import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot, SourceHealthFlag } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  observation,
  safeSourceHealth,
  safeProject,
  safeQuery,
  toSourceHealthFlag,
  type AnalysisDomain,
  type MarketAnalysisDomainObservation,
  type SourceCoverageAsOf
} from '@capabilities/shared-contracts'
import {
  crossAssetAnalysisRanges,
  crossAssetCaveatsOf,
  projectCrossAsset,
  readCrossAssetSnapshots
} from '@capabilities/market-watch'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'
import { capitalConditionsSnapshotPolicy } from '../contracts/capitalConditionsQueryContracts'
import { projectCapital } from '../public-query/capitalFactProjection'
import { registerCapitalConditionsQueryIpc } from '../ipc/capitalConditionsQueryIpc'
import { setCapitalConditionsToolReader } from '../tools/dashboardFactTools'
import { createDashboardSourceConnectionService, registerDashboardSourceConnectionIpc } from '@capabilities/data-sources'
import { macroCalendarTransportPolicy } from '@capabilities/event-watch/browser'
import { parseStablecoinCapitalSnapshot } from '../capital-conditions/stablecoinCapitalParser'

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
  now: CapabilityRuntimePorts['now']
  readPorts: CapabilityRuntimePorts['readPorts']
  /** 平台统一端口：装配传入时按 manifest ipc 通道自注册本能力 IPC（测试/过渡可省）。 */
  productId?: CapabilityRuntimePorts['productId']
  ipc?: CapabilityRuntimePorts['ipc']
  log?: CapabilityRuntimePorts['log']
  /**
   * 快照 id 生成器：统一 `CapabilityRuntimePorts` 暂未带该字段（归 Agent 框架/平台补）。
   * 缺省用 `mi-es-${randomUUID()}`，测试可注入固定值。
   */
  idFactory?: () => string
}>

type ConfiguredFundsLedgerRuntime = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: CapitalSnapshotReadPorts
}>

const FUNDS_LEDGER_ANALYSIS_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'

type FundsLedgerOwnReadPort = Readonly<{
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>
type MarketWatchReadPort = Readonly<{
  queryCrossAssetSnapshot?: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  getCrossAssetQueryFailure?: () => string | null
}>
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
function unifiedReads(readPorts: CapabilityRuntimePorts['readPorts']): CapitalSnapshotReadPorts {
  const marketWatch = (): MarketWatchReadPort | undefined => readPorts.get<MarketWatchReadPort>('market-watch')
  const intelligence = (): SourceHealthReadPort | undefined => readPorts.get<SourceHealthReadPort>('intelligence')
  return {
    queryCapitalConditionsSnapshot: async (input) => {
      const self = readPorts.get<FundsLedgerOwnReadPort>('funds-ledger')
      if (self === undefined) {
        return { state: 'unavailable', failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode }
      }
      return self.queryCapitalConditionsSnapshot(input)
    },
    queryMarketDivergence: async (input) => {
      const read = marketWatch()?.queryMarketDivergence
      if (read === undefined) throw new Error('market-watch-read-port-missing')
      return read(input)
    },
    queryCrossAssetSnapshot: async (input) => marketWatch()?.queryCrossAssetSnapshot?.(input),
    getCrossAssetQueryFailure: () => marketWatch()?.getCrossAssetQueryFailure?.() ?? null,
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

let configuredRuntime: ConfiguredFundsLedgerRuntime | undefined

/** 平台装配在启动时调用一次（只收统一 `CapabilityRuntimePorts`）；传 `undefined` 只供用例清理。 */
export function configureFundsLedgerRuntime(ports: FundsLedgerRuntimePorts | undefined): void {
  if (ports === undefined) {
    configuredRuntime = undefined
    setCapitalConditionsToolReader(undefined)
    return
  }
  const reads = unifiedReads(ports.readPorts)
  configuredRuntime = {
    now: ports.now,
    idFactory: ports.idFactory ?? (() => `mi-es-${globalThis.crypto.randomUUID()}`),
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: FUNDS_LEDGER_ANALYSIS_POLICY_VERSION,
    reads
  }
  // 工具与快照共用同一份能力读口（参数形状已由工具侧规范化）。
  setCapitalConditionsToolReader(input => reads.queryCapitalConditionsSnapshot(input as Readonly<{ asOf: string }>))
  if (ports.productId !== undefined && ports.ipc !== undefined) {
    const log = ports.log
    registerCapitalConditionsQueryIpc(
      ports.productId,
      ports.ipc.register,
      () => ({ queryCapitalConditionsSnapshot: (input) => reads.queryCapitalConditionsSnapshot(input) }),
      log === undefined ? undefined : (fields) => log('warn', 'MI_CAPITAL_READ_UNAVAILABLE', fields)
    )
    registerDashboardSourceConnectionIpc(ports.productId, ports.ipc.register, createDashboardSourceConnectionService({
      transportPolicy: {
        requestTimeoutMs: macroCalendarTransportPolicy.requestTimeoutMs,
        responseAcceptedMaxBytes: macroCalendarTransportPolicy.responseAcceptedMaxBytes,
        redirectMode: macroCalendarTransportPolicy.redirectMode
      },
      parseStablecoinCore: parseStablecoinCapitalSnapshot
    }))
  }
}

export function fundsLedgerRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

/** 与产品快照 caveat 闭集同名的资金面缺口码（能力不反向 import briefing）。 */
const CAPITAL_CAVEATS = Object.freeze({
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  sourceHealthUnavailable: 'source-health-unavailable'
})

/** 与产品矩阵同序：missingDomains 按这个顺序给，facts 排序也按这个域序。 */
const PANEL_DOMAINS: readonly AnalysisDomain[] = Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset'])
const FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])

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
    () => projectCapital(capital, divergence, asOf, facts, caveats, observations),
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
