import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type {
  AgentEvidenceRef,
  AgentFact,
  EvidenceSnapshot,
  SourceHealthFlag
} from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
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
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import { marketCalendarObservationPolicy, readAnalysisCalendarMonth } from '@capabilities/event-watch'
import type { MarketCalendarPage } from '@capabilities/event-watch/browser'

import type { FundingDomainQueryService } from '../contracts/fundingDomainQueryService'
import { projectFundingDomain } from './fundingDomainContext'
import { registerDerivativesQueryIpc } from '../ipc/derivativesQueryIpc'
import { derivativesQueryReadServices } from '../public-query/derivativesReadPorts'
import { setFundingRateHistoryToolReader, setOpenInterestHistoryToolReader } from '../tools/dashboardFactTools'
import {
  attachQueryEvidence,
  DERIVATIVES_SNAPSHOT_CAVEATS,
  POSITIONING_MATRIX_DOMAIN_ORDER,
  projectCalendarContext,
  projectCapitalFacts,
  sortPositioningFacts
} from './positioningSnapshotProjection'

/**
 * derivatives（戌狗 · 永续持仓与资金费率）`buildSnapshot` 的读口装配（§4.1.14 裁定 C）。
 *
 * 平台自动装配在启动时经统一 `CapabilityRuntimePorts` 调 `configureDerivativesRuntime(ports)` 一次；没配就抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。
 *
 * 本档读到的读数（与 `positioningProfile` 的六问白名单对应）：
 * - `funding`：本能力公开读口（资金费率、持仓名义额/24h 变化/组合态与合约拥挤度）；
 * - `cross-asset`：market-watch 公开读口（价格窗口与相对强弱）；
 * - `capital`：funds-ledger 公开读口（稳定币、ETF 净流与资本域背离）；
 * - `macro`：event-watch 公开读口（日历事件：事件名、计划时间等）。
 *
 * `sentiment` 与 `macro-research` 是反向依赖（两者都 dependsOn derivatives，直接 import 会成环，
 * 见 sentiment/macro-research 的 manifest），本档不读：它们如实进 `missingDomains`，不伪造读数。
 */

export type DerivativesReadPorts = Readonly<{
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  funding: FundingDomainQueryService
  /** 来源健康读口（站点级，由装配注入）；缺省时按产品口径记 `source-health-unavailable` 缺口。 */
  querySourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{
    sourceHealth: readonly SourceHealthFlag[]
    evidenceRefs: readonly AgentEvidenceRef[]
  }> | undefined>
}>

/** 统一端口收窄到本能力用到的字段（平台传完整 `CapabilityRuntimePorts`）。 */
export type DerivativesRuntimePorts = Pick<CapabilityRuntimePorts, 'now' | 'readPorts'>
  & Partial<Pick<CapabilityRuntimePorts, 'productId' | 'ipc' | 'log'>>

/** 过渡期产品装配的注入面（`analysisCapabilityRuntimeWiring`）；统一装配切走后删除。 */
export type DerivativesLegacyRuntimePorts = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: DerivativesReadPorts
}>

type EventWatchReadPort = Readonly<{
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
}>
type FundsLedgerReadPort = Readonly<{
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>
type MarketWatchReadPort = Readonly<{
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
}>
type DerivativesOwnReadPort = Readonly<{ funding: FundingDomainQueryService }>
type SourceHealthReadPort = Readonly<{
  querySourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{
    sourceHealth: readonly SourceHealthFlag[]
    evidenceRefs: readonly AgentEvidenceRef[]
  }> | undefined>
}>

let configuredRuntime: DerivativesLegacyRuntimePorts | undefined
let configuredPlatformPorts: DerivativesRuntimePorts | undefined

const READ_PORT_MISSING_ERROR = 'analysis-read-port-missing'
const DERIVATIVES_ANALYSIS_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'

function isPlatformPorts(
  ports: DerivativesRuntimePorts | DerivativesLegacyRuntimePorts
): ports is DerivativesRuntimePorts {
  return 'readPorts' in ports
}

/** 平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureDerivativesRuntime(ports: DerivativesRuntimePorts | undefined): void
/** 过渡期产品装配仍可按旧形注入；统一装配切走后删除此重载。 */
export function configureDerivativesRuntime(ports: DerivativesLegacyRuntimePorts | undefined): void
export function configureDerivativesRuntime(
  ports: DerivativesRuntimePorts | DerivativesLegacyRuntimePorts | undefined
): void {
  if (ports === undefined) {
    configuredRuntime = undefined
    configuredPlatformPorts = undefined
    setFundingRateHistoryToolReader(undefined)
    setOpenInterestHistoryToolReader(undefined)
    return
  }
  if (isPlatformPorts(ports)) {
    configuredRuntime = undefined
    configuredPlatformPorts = ports
    // 工具与快照共用本能力的公开读口：derivatives 读口对象本身晚绑定（存储/服务稍后注入也生效）。
    const funding = ports.readPorts.get<DerivativesOwnReadPort>('derivatives')?.funding
    if (funding === undefined) {
      setFundingRateHistoryToolReader(undefined)
      setOpenInterestHistoryToolReader(undefined)
    } else {
      setFundingRateHistoryToolReader(input => funding.queryFundingRateHistory(input as Parameters<FundingDomainQueryService['queryFundingRateHistory']>[0]))
      setOpenInterestHistoryToolReader(input => funding.queryOpenInterestHistory(input as Parameters<FundingDomainQueryService['queryOpenInterestHistory']>[0]))
    }
    if (ports.productId !== undefined && ports.ipc !== undefined) {
      registerDerivativesQueryIpc(
        ports.productId,
        ports.ipc.register,
        derivativesQueryReadServices,
        ports.log
      )
    }
    return
  }
  configuredPlatformPorts = undefined
  configuredRuntime = ports
  setFundingRateHistoryToolReader(input => ports.reads.funding.queryFundingRateHistory(input as Parameters<FundingDomainQueryService['queryFundingRateHistory']>[0]))
  setOpenInterestHistoryToolReader(input => ports.reads.funding.queryOpenInterestHistory(input as Parameters<FundingDomainQueryService['queryOpenInterestHistory']>[0]))
}

export function derivativesRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined || configuredPlatformPorts !== undefined
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

function unifiedReadsOf(ports: DerivativesRuntimePorts): DerivativesReadPorts {
  const readPort = <T>(capabilityId: string): T => {
    const port = ports.readPorts.get<T>(capabilityId)
    if (port === undefined) throw new Error(`${READ_PORT_MISSING_ERROR}:${capabilityId}`)
    return port
  }
  const eventWatch = readPort<EventWatchReadPort>('event-watch')
  const fundsLedger = readPort<FundsLedgerReadPort>('funds-ledger')
  const marketWatch = readPort<MarketWatchReadPort>('market-watch')
  const own = readPort<DerivativesOwnReadPort>('derivatives')
  const sourceHealth = ports.readPorts.get<SourceHealthReadPort>('data-sources')
  return {
    queryMarketCalendarMonth: input => eventWatch.queryMarketCalendarMonth(input),
    queryCapitalConditionsSnapshot: input => fundsLedger.queryCapitalConditionsSnapshot(input),
    ...(marketWatch.queryMarketDivergence === undefined
      ? {}
      : { queryMarketDivergence: (input: Readonly<{ asOf: string }>) => marketWatch.queryMarketDivergence!(input) }),
    queryCrossAssetSnapshot: input => marketWatch.queryCrossAssetSnapshot(input),
    ...(marketWatch.getCrossAssetQueryFailure === undefined
      ? {}
      : { getCrossAssetQueryFailure: () => marketWatch.getCrossAssetQueryFailure!() }),
    funding: own.funding,
    ...(sourceHealth?.querySourceHealth === undefined
      ? {}
      : { querySourceHealth: (input: Readonly<{ asOf: string }>) => sourceHealth.querySourceHealth!(input) })
  }
}

type RuntimeObservations = Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>

export async function buildPositioningSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  const platformPorts = configuredPlatformPorts
  if (runtime === undefined && platformPorts === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const eventGroupId = input.run.eventGroupId
  const reads = runtime !== undefined ? runtime.reads : unifiedReadsOf(platformPorts!)
  const now = runtime !== undefined ? runtime.now : platformPorts!.now
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: RuntimeObservations = {}

  // 1) 宏观日历（event-watch 公开读口）——持仓档第三问要的事件名与计划时间。
  const calendar = readAnalysisCalendarMonth(reads.queryMarketCalendarMonth, { month: asOf.slice(0, 7), asOf })
  safeProject(
    () => projectCalendarContext(calendar, asOf, facts, evidenceRefs, caveats, observations),
    observations, 'macro', DERIVATIVES_SNAPSHOT_CAVEATS.queryUnavailable
  )
  if (calendar.observations.length === 0 && calendar.caveats.includes(marketCalendarObservationPolicy.caveats.pageUnavailable)) {
    observations.macro = observation('unavailable', 'unavailable', 0, 0, [DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarUnavailable])
    caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarUnavailable)
  }

  // 2) 资本（funds-ledger 公开读口）+ 资本域背离（market-watch 公开读口）。
  const divergence = reads.queryMarketDivergence === undefined
    ? undefined
    : await safeQuery(() => reads.queryMarketDivergence!({ asOf }))
  const capital = await safeQuery(() => reads.queryCapitalConditionsSnapshot({ asOf }))
  safeProject(
    () => projectCapitalFacts(capital, divergence, asOf, facts, caveats, observations),
    observations, 'capital', DERIVATIVES_SNAPSHOT_CAVEATS.queryUnavailable
  )

  // 3) 持仓与费率（本能力公开读口）：两条读数一次取，再叠合约拥挤度。
  await projectFundingDomain({ queryService: reads.funding, asOf, facts, caveats, observations })

  // 4) 跨资产价格窗口（market-watch 公开读口）。
  const read = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  safeProject(
    () => projectCrossAsset(read.snapshots, asOf, facts, caveats, observations),
    observations, 'cross-asset', DERIVATIVES_SNAPSHOT_CAVEATS.queryUnavailable
  )
  crossAssetCaveatsOf({
    caveats,
    snapshots: [...read.snapshots.values()],
    asOf,
    failure: reads.getCrossAssetQueryFailure?.() ?? read.failure,
    log: () => undefined
  })

  // 5) 来源健康（站点级；未接时就记具名缺口）。
  const health = reads.querySourceHealth === undefined
    ? undefined
    : await safeQuery(() => reads.querySourceHealth!({ asOf }))
  const sourceHealth = health?.sourceHealth ?? []
  if (health === undefined) {
    caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.sourceHealthUnavailable)
  } else {
    for (const ref of health.evidenceRefs) {
      if (!evidenceRefs.has(ref.evidenceRefId)) evidenceRefs.set(ref.evidenceRefId, ref)
    }
  }

  attachQueryEvidence(facts, evidenceRefs, asOf)
  for (const domain of POSITIONING_MATRIX_DOMAIN_ORDER) {
    const state = observations[domain]
    if (state === undefined) {
      caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.queryUnavailable)
      continue
    }
    for (const caveat of state.caveats) {
      if (caveat !== 'query-not-run' && caveat !== 'domain-not-requested') caveats.add(caveat)
    }
  }
  const missingDomains = POSITIONING_MATRIX_DOMAIN_ORDER.filter(domain => observations[domain]?.queryState !== 'available')

  const context = {
    profileId: 'crypto-market-analysis-v1',
    asOf,
    dataCutoff: asOf,
    facts: sortPositioningFacts(facts),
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

  const runSnapshotId = input.run.snapshotId.trim()
  const snapshotId = runtime !== undefined
    ? runtime.idFactory()
    : runSnapshotId === '' ? `mi-es-${globalThis.crypto.randomUUID()}` : runSnapshotId
  const schemaVersion = runtime !== undefined
    ? runtime.schemaVersion
    : MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion
  const policyVersion = runtime !== undefined
    ? runtime.policyVersion
    : input.run.policyVersion.trim() === '' ? DERIVATIVES_ANALYSIS_POLICY_VERSION : input.run.policyVersion
  return Object.freeze({
    id: snapshotId,
    schemaVersion,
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
    createdAt: now(),
    policyVersion
  })
}

/** 这份快照的事实域（与产品矩阵同序）。 */
export const positioningSnapshotDomains: readonly string[] = Object.freeze([...POSITIONING_MATRIX_DOMAIN_ORDER])

/** 这份快照至少应覆盖的读数能力（供装配核对 dependsOn 与读口一致）。 */
export const positioningSnapshotReadCapabilities: readonly string[] = Object.freeze(['market-watch', 'funds-ledger', 'event-watch'])
