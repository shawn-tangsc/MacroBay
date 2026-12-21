import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { MARKET_ANALYSIS_CONTRACT_POLICY, type EventGroup } from '@capabilities/briefing/browser'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import type { FundingDomainQueryService } from '@capabilities/derivatives'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { SentimentLegService } from '@capabilities/sentiment'

import type {
  IntelligenceNewsReadPorts,
  IntelligenceResolvedRuntime,
  IntelligenceRuntimeReads,
  NewsSentimentSnapshotWebEvidence
} from './newsSentimentSnapshotContext'
import type { NewsSentimentStore } from '../news-sentiment/newsSentimentStore'
import { configureNewsSentimentProductId } from '../news-sentiment/newsSentimentIdentity'
import {
  configureIntelligenceIpc,
  type IntelligenceIpcServicePorts
} from '../ipc/registerIntelligenceIpc'
export type { IntelligenceIpcServicePorts } from '../ipc/registerIntelligenceIpc'

/**
 * intelligence 能力运行时端口的唯一持有处（§4.1.14 C / §4.1.15 W2 / §4.1.20.6 ①）。
 *
 * `configureIntelligenceRuntime(ports)` 收统一 `CapabilityRuntimePorts`（按本能力用到的字段收窄）：
 * - 平台侧：`productId` / `now` / `log` / `analysisRepository`；
 * - 跨能力读口：`ports.readPorts.get('<capabilityId>')`，调用时现取（读口晚绑定）；
 * - 能力自有数据读口与宏观寻址、联网取证等暂未进入统一端口的过渡字段，经
 *   `configureIntelligenceServicePorts(ports)` 单独注入（与 data-sources 同一过渡做法）。
 *
 * `configuredIntelligenceRuntime()` 每次现组解析后的内部运行时（reads 里对读口的引用保持晚绑定）。
 */
export type IntelligenceRuntimePorts = Readonly<{
  /** product.manifest.id，由平台按当前产品注入；任务 id 前缀与到达通知身份由它派生。 */
  productId: CapabilityRuntimePorts['productId']
  now?: CapabilityRuntimePorts['now']
  log?: CapabilityRuntimePorts['log']
  readPorts?: CapabilityRuntimePorts['readPorts']
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
  /** 平台统一 IPC 端口：能力自己的通道经 `ipc.register` 自注册（manifest `ipc[].channel` 同源）。 */
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
}>

/** 能力自有数据读口（流水线/新闻库/事件组与证据）：尚未由能力自建，过渡由产品装配注入。 */
export type IntelligenceOwnDataPorts = Readonly<{
  listItems: IntelligenceNewsReadPorts['listItems']
  readItem?: IntelligenceNewsReadPorts['readItem']
  listRevisions: IntelligenceNewsReadPorts['listRevisions']
  latestNewsSentiment: IntelligenceNewsReadPorts['latestNewsSentiment']
  queryNewsSentiment?: IntelligenceNewsReadPorts['queryNewsSentiment']
  evidence: IntelligenceNewsReadPorts['evidence']
  repository: IntelligenceNewsReadPorts['repository']
  newsJudgementOf?: IntelligenceNewsReadPorts['newsJudgementOf']
  getSourceHealth?: IntelligenceNewsReadPorts['getSourceHealth']
}>

/** 过渡期服务端口：统一 `CapabilityRuntimePorts` 尚未覆盖的产品侧依赖（到期随平台端口补齐删除）。 */
export type IntelligenceServicePorts = Readonly<{
  idFactory?: () => string
  schemaVersion?: EvidenceSnapshot['schemaVersion']
  policyVersion?: string
  ownData?: IntelligenceOwnDataPorts
  /**
   * 舆情库保留期句柄（产品装配传入「取当前库」的口，库重建后仍指向新库）。
   * `intelligenceReadPorts.newsRetentionTarget` 用它晚绑定 `createNewsSentimentRetentionTarget`，
   * 供 data-sources 的每日清理经 `ports.readPorts.get('intelligence')` 取用。
   */
  newsStore?: () => Pick<NewsSentimentStore, 'purgeBefore'> | undefined
  /** 宏观非日历三路（macro-research 与 intelligence 成环，过渡由装配注入）。 */
  macroDomain?: IntelligenceNewsReadPorts['macroDomain']
  /** 冻结前联网取证（平台搜索口的透传）。 */
  webEvidence?: NewsSentimentSnapshotWebEvidence
}>

type MarketWatchReadPort = Readonly<{
  queryCrossAssetSnapshot?: (input: Readonly<{
    range: CrossAssetRange
    asOf: string
    knowledgeAt: string
  }>) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
}>

type DerivativesReadPort = Readonly<{ funding?: FundingDomainQueryService }> & Partial<FundingDomainQueryService>

type FundsLedgerReadPort = Readonly<{
  queryCapitalConditionsSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>

type EventWatchReadPort = Readonly<{
  queryMarketCalendarMonth?: IntelligenceNewsReadPorts['queryMarketCalendarMonth']
}>

const UNAVAILABLE_FUNDING: FundingDomainQueryService = Object.freeze({
  queryFundingRateHistory: async () => ({ state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const }),
  queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'open-interest-history-query-unavailable' as const }),
  hasFuturesCrowding: () => false
})

const UNAVAILABLE_CAPITAL: CapitalConditionsSnapshotResult = Object.freeze({
  state: 'unavailable',
  failureCode: 'capital-conditions-query-unavailable'
})

const UNAVAILABLE_SENTIMENT: SentimentLegService = Object.freeze({
  queryFearGreedSnapshot: async () => ({ state: 'unavailable' as const, failureCode: 'fear-greed-query-unavailable' as const })
})

let configuredRuntimePorts: IntelligenceRuntimePorts | undefined
let configuredServicePorts: IntelligenceServicePorts | undefined
let configuredIpcServices: IntelligenceIpcServicePorts | undefined

/** 统一端口与服务端口齐了就注册能力 IPC；同一 productId 一个 configure 周期只注册一次。 */
function syncIntelligenceIpc(): void {
  const ports = configuredRuntimePorts
  const services = configuredIpcServices
  const register = ports?.ipc?.register
  if (ports === undefined || register === undefined || services === undefined) return
  configureIntelligenceIpc({ productId: ports.productId, ipc: { register }, ...services })
}

/** 平台装配在启动时按统一 `CapabilityRuntimePorts` 调用一次；传 `undefined` 只供用例清理。 */
export function configureIntelligenceRuntime(ports: IntelligenceRuntimePorts | undefined): void {
  configuredRuntimePorts = ports
  configureNewsSentimentProductId(ports?.productId)
  syncIntelligenceIpc()
}

/** 过渡期服务端口注入（产品侧自有数据读口等）；传 `undefined` 只供用例清理。 */
export function configureIntelligenceServicePorts(ports: IntelligenceServicePorts | undefined): void {
  configuredServicePorts = ports
  syncIntelligenceIpc()
}

/**
 * 过渡：能力 IPC handler 的服务端口（查询服务/舆情库出口/六条读口/作业入队），由装配注入。
 * 与 ownData 分开，是为了产品装配可以只补 IPC 所需的出口而不覆盖分析读口。
 */
export function configureIntelligenceIpcServicePorts(ports: IntelligenceIpcServicePorts | undefined): void {
  configuredIpcServices = ports
  syncIntelligenceIpc()
}

export function intelligenceRuntimeConfigured(): boolean {
  return configuredIntelligenceRuntime() !== undefined
}

/** 舆情库保留期句柄（装配已给且当前库存在时）；读口用它构造 retention target。 */
export function configuredNewsRetentionStore(): Pick<NewsSentimentStore, 'purgeBefore'> | undefined {
  return configuredServicePorts?.newsStore?.()
}

function fundingOf(port: DerivativesReadPort | undefined): FundingDomainQueryService {
  if (port?.funding !== undefined) return port.funding
  if (typeof port?.queryFundingRateHistory === 'function' && typeof port?.queryOpenInterestHistory === 'function') {
    return port as FundingDomainQueryService
  }
  return UNAVAILABLE_FUNDING
}

function sentimentOf(port: Partial<SentimentLegService> | undefined): SentimentLegService {
  if (port?.queryFearGreedSnapshot === undefined) return UNAVAILABLE_SENTIMENT
  return {
    queryFearGreedSnapshot: port.queryFearGreedSnapshot,
    ...(port.querySentimentOptionsCard === undefined ? {} : { querySentimentOptionsCard: port.querySentimentOptionsCard })
  }
}

function repositoryOf(
  repository: CapabilityRuntimePorts['analysisRepository'] | undefined
): IntelligenceNewsReadPorts['repository'] | undefined {
  if (repository === undefined) return undefined
  return {
    getEventGroup: (eventGroupId) => repository.getEventGroup(eventGroupId) as unknown as EventGroup | undefined,
    listRuns: () => repository.listRuns?.() ?? [],
    listSnapshots: (eventGroupId) => repository.listSnapshots?.(eventGroupId) ?? [],
    triggeredItemIdOf: (run) => (run as Readonly<{ triggeredItemId?: string }>).triggeredItemId,
    ...(repository.triggerOf === undefined ? {} : { triggerOf: repository.triggerOf }),
    ...(repository.latestNewsSentimentByStoryKey === undefined
      ? {}
      : { latestNewsSentimentByStoryKey: repository.latestNewsSentimentByStoryKey })
  }
}

/** 已配置的运行时（未配置或自有数据读口未给返回 undefined）；同包钩子只读端口，不自己配置。 */
export function configuredIntelligenceRuntime(): IntelligenceResolvedRuntime | undefined {
  const ports = configuredRuntimePorts
  if (ports === undefined) return undefined
  const service = configuredServicePorts
  const own = service?.ownData
  const repository = own?.repository ?? repositoryOf(ports.analysisRepository)
  if (service === undefined || own === undefined || repository === undefined) return undefined

  const lookup = <T>(capabilityId: string): T | undefined => ports.readPorts?.get<T>(capabilityId)
  const marketWatch = lookup<MarketWatchReadPort>('market-watch')
  const derivatives = lookup<DerivativesReadPort>('derivatives')
  const fundsLedger = lookup<FundsLedgerReadPort>('funds-ledger')
  const sentimentPort = lookup<Partial<SentimentLegService>>('sentiment')
  const eventWatch = lookup<EventWatchReadPort>('event-watch')

  const reads: IntelligenceRuntimeReads = {
    listItems: own.listItems,
    ...(own.readItem === undefined ? {} : { readItem: own.readItem }),
    listRevisions: own.listRevisions,
    latestNewsSentiment: own.latestNewsSentiment,
    ...(own.queryNewsSentiment === undefined ? {} : { queryNewsSentiment: own.queryNewsSentiment }),
    evidence: own.evidence,
    repository,
    ...(own.newsJudgementOf === undefined ? {} : { newsJudgementOf: own.newsJudgementOf }),
    ...(own.getSourceHealth === undefined ? {} : { getSourceHealth: own.getSourceHealth }),
    queryCrossAssetSnapshot: marketWatch?.queryCrossAssetSnapshot ?? (async () => undefined),
    ...(marketWatch?.getCrossAssetQueryFailure === undefined
      ? {}
      : { getCrossAssetQueryFailure: marketWatch.getCrossAssetQueryFailure }),
    ...(marketWatch?.queryMarketDivergence === undefined
      ? {}
      : { queryMarketDivergence: marketWatch.queryMarketDivergence }),
    funding: fundingOf(derivatives),
    queryCapitalConditionsSnapshot: fundsLedger?.queryCapitalConditionsSnapshot ?? (async () => UNAVAILABLE_CAPITAL),
    sentiment: sentimentOf(sentimentPort),
    ...(eventWatch?.queryMarketCalendarMonth === undefined
      ? {}
      : { queryMarketCalendarMonth: eventWatch.queryMarketCalendarMonth }),
    ...(service.macroDomain === undefined ? {} : { macroDomain: service.macroDomain }),
    ...(ports.log === undefined
      ? {}
      : { logDiagnostic: (line: string) => ports.log?.('info', 'intelligence-analysis-diagnostic', { line }) }),
    ...(service.webEvidence === undefined ? {} : { webEvidence: service.webEvidence })
  }

  return {
    productId: ports.productId,
    now: ports.now ?? (() => new Date().toISOString()),
    idFactory: service.idFactory ?? (() => `${ports.productId}-es-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`),
    schemaVersion: service.schemaVersion ?? MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: service.policyVersion ?? 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads
  }
}
