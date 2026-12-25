import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { registerAskBotWorkflow } from '@platform/ai/agent/capabilities/askBot'
import { MARKET_ANALYSIS_CONTRACT_POLICY, type EventGroup } from '@capabilities/briefing/browser'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import type { FundingDomainQueryService } from '@capabilities/derivatives'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { SentimentLegService } from '@capabilities/sentiment'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import type {
  IntelligenceNewsReadPorts,
  IntelligenceResolvedRuntime,
  IntelligenceRuntimeReads
} from './newsSentimentSnapshotContext'
import type { NewsSentimentStore } from '../news-sentiment/newsSentimentStore'
import type { NewsSentimentEventKind } from '../schema/newsSentiment'
import { configureNewsSentimentProductId } from '../news-sentiment/newsSentimentIdentity'
import { registerIntelligenceIpc, type IntelligenceIpcServicePorts } from '../ipc/registerIntelligenceIpc'
import { createIntelligenceSelfRuntime, type IntelligenceSelfRuntime } from '../application/intelligenceSelfRuntime'
import { registerMarketRetention, registerTranslationRecordsCache } from '@capabilities/data-sources'
import { setXBloggersMetricsPort } from '../x-bloggers/xBloggersMetricsSink'
import { wireNewsWorkflow } from '../askbot/wireNewsWorkflow'
import { setNewsSentimentLogSink } from '../news-sentiment/newsSentimentScoringLog'
import { installIntelligenceReadPortForRuntime } from '../public-query/intelligenceReadPorts'
import { allSources } from '@capabilities/data-sources/browser'
import { setIntelligenceReadToolsPort } from '../tools/intelligenceReadTools'
import { setIntelligenceSourceOpsToolsPort } from '../tools/intelligenceSourceOpsTools'
import {
  handleGetDailyPulseWithDeps,
  handleGetIntelligenceTimelineWithDeps,
  handleGetLatestConclusionWithDeps
} from '../tools/intelligenceReadHandlers'
import { registerIntelligencePipelineJobs } from '../jobs/registerIntelligencePipelineJobs'
import {
  INTELLIGENCE_BLOGGER_VALUE_JOB,
  INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB,
  SQUARE_HOT_TOPICS_JOB_ID
} from '../jobs/jobIds'
import { newsAnalysisAuthorOfAgentId } from './newsAnalysisAuthors'
import { setNewsAnalysisMainDutyBusyProbe } from '../application/monkeySquadStatus'
import { registerNewsDailyDigestRuntime } from '../daily-digest/newsDailyDigestWiring'
import { registerBloggerValueRuntime } from '../blogger-value/bloggerValueWiring'
import { registerBloggerHighGrowthRuntime } from '../blogger-growth/bloggerHighGrowthWiring'
import {
  buildPlatformCapabilityCatalog,
  CAPABILITY_DISCOVERY_DOMAIN_ORDER
} from '@platform/ai/product-tools/capabilityCatalog'
import { setIntelligenceCapabilitiesCatalogPort } from '../tools/describeCapabilitiesTool'
import { setIntelligenceQueryToolsPort } from '../tools/intelligenceQueryTools'
import { setBloggerPostsToolReader } from '../tools/bloggerPostsTool'
import {
  setNewsMaterialItemResolver,
  setNewsMaterialsToolReader,
  setNewsSentimentQueryPort,
  type NewsSentimentQueryPort
} from '../tools/newsTools'
import { createNewsMaterialReadAccess } from '../store/newsMaterialReadAccess'
import { createNewsMaterialsFeedReader, setNewsMaterialsFeedReader } from '../news-sentiment/newsMaterialsFeedRead'
import { setHotTopicBoardReader, setWorthyTopicsReader } from '../square-hot-topics/squareHotTopicsWorthy'
import { createNewsDetailMagnitudeOf, createNewsPushMagnitudeOf } from './analysisNewsPushMagnitudeWiring'
import { newsSentimentEscalationHandoff } from '../news-sentiment/newsSentimentEscalationHandoff'
import type { NewsBodyEnrichment } from './analysisNewsBodyEnsure'
import { monkeyHandoffEventKeyOf } from '../contracts/monkeyHandoff'
import { buildNewsHandoffWrite, type NewsHandoffWriteInput } from './monkeyHandoffWrite'

/**
 * intelligence 能力运行时端口的唯一持有处（§4.1.20.6 ①）。
 *
 * 只收统一 `CapabilityRuntimePorts`：平台字段走 `ports.*`，跨能力读口走
 * `ports.readPorts.get(...)`；能力自有数据（流水线、新闻库、查询/服务、IPC handler）由
 * `createIntelligenceSelfRuntime(ports)` 按 `ports.dataDir` 自建，不再接收产品服务实例。
 */
export type IntelligenceRuntimePorts = Pick<
  CapabilityRuntimePorts,
  | 'productId' | 'dataDir' | 'now' | 'newId' | 'jobRuntime' | 'workerRuntime' | 'eventBusRuntime'
  | 'ipc' | 'notifications' | 'platformFetch' | 'structuredModelInvocation' | 'analysisRepository'
  | 'readPorts' | 'webSearch' | 'webEvidence' | 'readPlatformPage' | 'getAppLanguage' | 'getTimeZone' | 'getProviderState'
  | 'registerCache' | 'onSettingsCommitted'
> & Readonly<{ log?: CapabilityRuntimePorts['log'] }>

/** 测试注入面：只给用例用，不参与产品装配（生产只走 `configureIntelligenceRuntime(ports)`）。 */
export type IntelligenceRuntimeTestInput = Readonly<{
  ports?: Partial<IntelligenceRuntimePorts> & Readonly<{ productId: string }>
  ownData?: Partial<IntelligenceNewsReadPorts>
  newsStore?: () => Pick<NewsSentimentStore, 'purgeBefore'> | undefined
  macroDomain?: IntelligenceNewsReadPorts['macroDomain']
  idFactory?: () => string
  schemaVersion?: EvidenceSnapshot['schemaVersion']
  policyVersion?: string
  ipcServices?: IntelligenceIpcServicePorts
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
type FundsLedgerReadPort = Readonly<{ queryCapitalConditionsSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult> }>
type EventWatchReadPort = Readonly<{
  queryMarketCalendarMonth?: IntelligenceNewsReadPorts['queryMarketCalendarMonth']
  /** 丑牛发布级读口（跨源同题候选）：走 event-watch 公开读口透传，不读内部表、不反向依赖。 */
  queryMacroReleases?: IntelligenceNewsReadPorts['queryMacroReleases']
}>
type MacroResearchReadPort = Readonly<{ projectMacroDomain?: IntelligenceNewsReadPorts['macroDomain'] }>

const UNAVAILABLE_FUNDING: FundingDomainQueryService = Object.freeze({
  queryFundingRateHistory: async () => ({ state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const }),
  queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'open-interest-history-query-unavailable' as const }),
  hasFuturesCrowding: () => false
})
const UNAVAILABLE_CAPITAL: CapitalConditionsSnapshotResult = Object.freeze({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' })
const UNAVAILABLE_SENTIMENT: SentimentLegService = Object.freeze({
  queryFearGreedSnapshot: async () => ({ state: 'unavailable' as const, failureCode: 'fear-greed-query-unavailable' as const })
})

let configuredPorts: IntelligenceRuntimePorts | undefined
let configuredSelf: IntelligenceSelfRuntime | undefined
let testInput: IntelligenceRuntimeTestInput | undefined
const registeredRegistrars = new WeakSet<object>()
const registeredJobRuntimes = new WeakSet<object>()
/** 每日摘要的调度/监听清理句柄（configure(undefined) 与 dispose 时释放）。 */
let newsDailyDigestDispose: (() => void) | undefined
/** 博主帖信息价值闸门 job 的清理句柄。 */
let bloggerValueDispose: (() => void) | undefined
/** 博主帖高增速提醒 job 的清理句柄。 */
let bloggerHighGrowthDispose: (() => void) | undefined

function syncIpc(): void {
  const ports = configuredPorts
  if (ports === undefined || configuredSelf === undefined) return
  if (registeredRegistrars.has(ports.ipc.register)) return
  registeredRegistrars.add(ports.ipc.register)
  registerIntelligenceIpc(ports.ipc.register, ports.productId, configuredSelf.ipc)
}

/**
 * 主职责忙探针（mainDutyIdle，架构 §3.2）：青尾/墨尾主职责 job 有 queued/running 即忙。
 * 探针缺失/读失败按忙处理（fail-closed），不让兼职在热点/博主帖在跑时被拉去跑新闻分析。
 */
function createMainDutyBusyProbe(jobRuntime: IntelligenceRuntimePorts['jobRuntime']): (agentId: string) => boolean {
  return (agentId: string) => {
    const mainDuty = newsAnalysisAuthorOfAgentId(agentId)?.mainDuty
    if (mainDuty === undefined) return true
    if (mainDuty === 'none') return false
    const jobIds = mainDuty === 'hot-topics'
      ? [SQUARE_HOT_TOPICS_JOB_ID]
      : [SQUARE_HOT_TOPICS_JOB_ID, INTELLIGENCE_BLOGGER_VALUE_JOB]
    try {
      if (typeof jobRuntime.listRuns !== 'function') return true
      return jobIds.some((definitionId) =>
        jobRuntime.listRuns({ definitionId, statuses: ['queued', 'running'], limit: 1 }).length > 0)
    } catch {
      return true
    }
  }
}

/** 3 条读工具 + 4 条源运维/翻译状态工具的服务端口：直接接自建运行时与跨能力读口。 */
function bindIntelligenceToolPorts(ports: IntelligenceRuntimePorts, self: IntelligenceSelfRuntime): void {
  const service = self.service
  setIntelligenceReadToolsPort({
    getIntelligenceTimeline: (input) =>
      handleGetIntelligenceTimelineWithDeps(input, { service: service as never }),
    getLatestConclusion: (input) =>
      handleGetLatestConclusionWithDeps(input, { repository: ports.analysisRepository as never }),
    getDailyPulse: (input) =>
      handleGetDailyPulseWithDeps(input, {
        publicQueryService: {
          queryFearGreedSnapshot: async (queryInput: Readonly<{ asOf: string }>) => {
            const sentiment = ports.readPorts?.get<{ queryFearGreedSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown> }>('sentiment')
            if (sentiment?.queryFearGreedSnapshot === undefined) throw new Error('fear-greed-read-port-unavailable')
            return sentiment.queryFearGreedSnapshot(queryInput) as never
          },
          queryFundingRateHistory: async (queryInput: Readonly<{ asOf: string }>) => {
            const derivatives = ports.readPorts?.get<{
              queryFundingRateHistory?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
              funding?: { queryFundingRateHistory?: (input: Readonly<{ asOf: string }>) => Promise<unknown> }
            }>('derivatives')
            const read = derivatives?.funding?.queryFundingRateHistory ?? derivatives?.queryFundingRateHistory
            if (read === undefined) throw new Error('funding-read-port-unavailable')
            return read(queryInput) as never
          },
          queryCapitalConditionsSnapshot: async (queryInput: Readonly<{ asOf: string }>) => {
            const fundsLedger = ports.readPorts?.get<{ queryCapitalConditionsSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown> }>('funds-ledger')
            if (fundsLedger?.queryCapitalConditionsSnapshot === undefined) throw new Error('capital-conditions-read-port-unavailable')
            return fundsLedger.queryCapitalConditionsSnapshot(queryInput) as never
          }
        } as never,
        newsSentiment: {
          get query() { return self.ipc.newsSentiment?.query }
        } as never,
        sourceProfileStore: self.profileStore,
        sourceDeclarations: () => allSources() as never
      })
  })
  setIntelligenceSourceOpsToolsPort({
    sourceRead: {
      jobRuntime: ports.jobRuntime,
      sources: {
        getOperationsHealth: () => service.getOperationsHealth(),
        listDefinitions: () => self.sourcesService.listDefinitions(),
        listProfiles: () => self.sourcesService.listProfiles(),
        getDetail: (sourceId) => self.sourcesService.getDetail(sourceId)
      }
    },
    translationStatus: self.translationService
  })
}

export function configureIntelligenceRuntime(
  ports: IntelligenceRuntimePorts | undefined
): Readonly<{ start: () => Promise<void>; dispose?: () => void }> | void {
  if (ports === undefined) {
    newsDailyDigestDispose?.()
    newsDailyDigestDispose = undefined
    bloggerValueDispose?.()
    bloggerValueDispose = undefined
    bloggerHighGrowthDispose?.()
    bloggerHighGrowthDispose = undefined
    configuredPorts = undefined
    configuredSelf = undefined
    configureNewsSentimentProductId(undefined)
    installIntelligenceReadPortForRuntime(undefined)
    setIntelligenceCapabilitiesCatalogPort(undefined)
    setIntelligenceQueryToolsPort(undefined)
    setNewsSentimentQueryPort(undefined)
    setNewsMaterialsToolReader(undefined)
    setNewsMaterialItemResolver(undefined)
    setIntelligenceReadToolsPort(undefined)
    setIntelligenceSourceOpsToolsPort(undefined)
    setBloggerPostsToolReader(undefined)
    setWorthyTopicsReader(undefined)
    setHotTopicBoardReader(undefined)
    setNewsMaterialsFeedReader(undefined)
    setXBloggersMetricsPort(undefined)
    setNewsAnalysisMainDutyBusyProbe(undefined)
    return
  }
  configuredPorts = ports
  configuredSelf = createIntelligenceSelfRuntime(ports)
  setNewsAnalysisMainDutyBusyProbe(createMainDutyBusyProbe(ports.jobRuntime))
  setNewsMaterialsFeedReader(createNewsMaterialsFeedReader({
    dataDir: () => ports.dataDir,
    newsStore: () => configuredSelf?.newsStore()
  }))
  configureNewsSentimentProductId(ports.productId)
  installIntelligenceReadPortForRuntime(configuredSelf.readPort)
  bindIntelligenceToolPorts(ports, configuredSelf)
  if (!registeredJobRuntimes.has(ports.jobRuntime)) {
    registeredJobRuntimes.add(ports.jobRuntime)
    registerIntelligencePipelineJobs(ports.jobRuntime, {
      pipeline: configuredSelf.pipeline,
      getNewsSentiment: () => configuredSelf?.newsSentimentJobs()
    })
    // r57 P0：10 分钟一轮的 dispatch sweeper（内部维护作业；注册后一直排期）。
    ports.jobRuntime.setSchedule({
      id: INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB,
      owner: 'capability',
      capabilityId: 'intelligence',
      handlerId: INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB,
      title: 'Sweep news analysis dispatches',
      audience: 'internal',
      trigger: { kind: 'interval', intervalMs: 10 * 60 * 1000, anchor: 'lastComplete' },
      payload: {}
    })
    // r57 P1：每日「申猴情报摘要」——每天 20:00 读者时区调度，按读者时区日期幂等。
    newsDailyDigestDispose?.()
    newsDailyDigestDispose = registerNewsDailyDigestRuntime({
      jobRuntime: ports.jobRuntime,
      ports,
      self: () => configuredSelf
    }).dispose
    // r55 §十二：博主帖「信息价值」闸门——5 分钟一轮，判 keep/drop 并清理 drop。
    bloggerValueDispose?.()
    bloggerValueDispose = registerBloggerValueRuntime({
      jobRuntime: ports.jobRuntime,
      dataDir: ports.dataDir,
      now: ports.now,
      ...(ports.log === undefined ? {} : { log: ports.log }),
      self: () => configuredSelf
    }).dispose
    // r55 §8.3.4：博主帖浏览增速高提醒（5 分钟一轮；手机通知 + we-media triggered 账本）。
    bloggerHighGrowthDispose?.()
    bloggerHighGrowthDispose = registerBloggerHighGrowthRuntime({
      jobRuntime: ports.jobRuntime,
      ports,
      self: () => configuredSelf
    }).dispose
  }
  if (ports.log !== undefined) setNewsSentimentLogSink((level, marker, fields) => ports.log?.(level, marker, fields))
  wireNewsWorkflow({ register: registerAskBotWorkflow, dataDir: ports.dataDir, ...(ports.log === undefined ? {} : { log: ports.log }) })
  registerMarketRetention({ jobRuntime: ports.jobRuntime, rawRecordStore: configuredSelf.rawRecordStore })
  if (ports.registerCache !== undefined) {
    registerTranslationRecordsCache({
      productId: ports.productId,
      registerProductCache: ports.registerCache,
      translation: configuredSelf.translationService
    })
  }
  // 能力清单由平台从生成的 capabilityTools 构建；不再由产品目录表注入。
  setIntelligenceCapabilitiesCatalogPort({
    getAppLanguage: ports.getAppLanguage,
    domainOrder: CAPABILITY_DISCOVERY_DOMAIN_ORDER,
    capabilities: () => buildPlatformCapabilityCatalog({ productId: ports.productId })
  })
  // 本能力自建的读口/新闻库直接接到自己的工具端口，不再由产品装配注入第二份。
  const readPort = configuredSelf.readPort
  setIntelligenceQueryToolsPort({
    queryRelatedEvents: input => readPort.queryRelatedEvents(input as never),
    queryImpactTimeline: input => readPort.queryImpactTimeline(input as never),
    getEvidenceExcerpt: input => readPort.getEvidenceExcerpt(input as never),
    getSourceHealth: input => readPort.getSourceHealth(input as never)
  })
  setNewsSentimentQueryPort(() => configuredSelf?.ipc.newsSentiment?.query as NewsSentimentQueryPort | undefined)
  setBloggerPostsToolReader(configuredSelf.reads.readBloggerFeed)
  setNewsMaterialsToolReader(createNewsMaterialReadAccess({ dataDir: () => ports.dataDir }))
  setNewsMaterialItemResolver(({ title, publishedAt }) => {
    const store = configuredSelf?.newsStore()
    if (store === undefined) return { reason: '新闻库未接线' }
    try {
      const itemId = store.findItemIdByTitle({ title, publishedAt })
      return itemId === undefined ? {} : { itemId }
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error) }
    }
  })
  syncIpc()
  return {
    // Startup chain: materialise default profiles and restore saved sources. Without this the
    // source-owned schedules (macro market, real DXY, Binance XAU, cross-asset index, ...) are never
    // armed, so every collector only runs its one startup tick after a restart.
    start: async () => { await configuredSelf?.sourcesService.initializeRuntime() },
    dispose: () => {
      newsDailyDigestDispose?.()
      newsDailyDigestDispose = undefined
      bloggerValueDispose?.()
      bloggerValueDispose = undefined
      bloggerHighGrowthDispose?.()
      bloggerHighGrowthDispose = undefined
    }
  }
}

/** 用例专用：只注入读口与身份字段，不建真实存储。 */
export function configureIntelligenceRuntimeForTests(input: IntelligenceRuntimeTestInput | undefined): void {
  if (input === undefined) {
    testInput = undefined
    configuredSelf = undefined
    configureNewsSentimentProductId(undefined)
    installIntelligenceReadPortForRuntime(undefined)
    setBloggerPostsToolReader(undefined)
    return
  }
  testInput = input
  configuredSelf = undefined
  configureNewsSentimentProductId(input.ports?.productId)
  if (input.ipcServices !== undefined && input.ports?.ipc !== undefined) {
    const register = input.ports.ipc.register
    if (!registeredRegistrars.has(register)) {
      registeredRegistrars.add(register)
      registerIntelligenceIpc(register, input.ports.productId, input.ipcServices)
    }
  }
}

export function intelligenceRuntimeConfigured(): boolean {
  return configuredSelf !== undefined || testInput !== undefined
}

/** 自建运行时持有的共享存储（profile / raw records / 取文）与流水线读数：供跨能力读口晚绑定取用。 */
export function configuredIntelligenceSelfRuntime(): IntelligenceSelfRuntime | undefined {
  return configuredSelf
}

/**
 * 平台 AR 运行时装配要的舆情读写口（现取当前自建运行时，库重建后仍指向新 store）：
 * 正文补全、按归并键判定、升级行、量级与 `newsBodyOf`。未配置运行时返回 undefined。
 */
export function configuredIntelligenceNewsAccess(): Readonly<{
  newsBodyEnrichment?: NewsBodyEnrichment
  latestNewsSentimentByStoryKey: (storyKey: string, asOf: string) => ReturnType<IntelligenceSelfRuntime['newsStore']> extends infer S ? S extends { getLatestSentimentByStoryKey: (...args: never[]) => infer R } ? R : unknown : never
  escalationByItemId: (itemId: string) => unknown
  newsBodyOf: (itemId: string) => string | undefined
  /** 申猴第一问的 13 类事件类回写：只改这条新闻最新一行的 event_kind（S4）。 */
  recordNewsEventKind: (itemId: string, eventKind: NewsSentimentEventKind | undefined) => void
  /** 申猴新闻 → 辰龙 event 交接的确定性写侧（A6–A9，2026-12-24）：门槛在代码，模型只回字段。 */
  recordNewsHandoff: (input: NewsHandoffWriteInput) => Promise<void>
  newsPushMagnitudeOf: ReturnType<typeof createNewsPushMagnitudeOf>
  magnitudeOf: ReturnType<typeof createNewsDetailMagnitudeOf>
  onSignalsQueued: ReturnType<typeof newsSentimentEscalationHandoff>
}> | undefined {
  if (configuredSelf === undefined) return undefined
  const self = configuredSelf
  const storeOf = () => self.newsStore()
  const jobs = self.newsSentimentJobs()
  return {
    ...(jobs === undefined ? {} : { newsBodyEnrichment: { enrichItems: jobs.enrichItems } }),
    latestNewsSentimentByStoryKey: (storyKey, asOf) => storeOf()?.getLatestSentimentByStoryKey(storyKey, asOf) as never,
    escalationByItemId: (itemId) => storeOf()?.escalations?.get?.(itemId),
    newsBodyOf: (itemId) => storeOf()?.getDocument(itemId)?.bodyText,
    recordNewsEventKind: (itemId, eventKind) => { storeOf()?.updateEventKind(itemId, eventKind) },
    recordNewsHandoff: async (input) => {
      const handoffStore = self.monkeyHandoffStore
      if (handoffStore === undefined) throw new Error('monkey-handoff-store-unavailable')
      const row = storeOf()?.getNewestSentiment(input.itemId)
      const storyKey = input.storyKey?.trim() ? input.storyKey.trim() : row?.storyKey
      const handoffId = storyKey?.trim() ? storyKey.trim() : `item:${input.itemId}`
      const write = buildNewsHandoffWrite({
        ...input,
        title: input.title.trim().length > 0 ? input.title : (row?.title ?? input.itemId),
        ...(storyKey === undefined ? {} : { storyKey }),
        ...(input.sourceId === undefined && row?.sourceId !== undefined ? { sourceId: row.sourceId } : {}),
        ...(input.sourceName === undefined && row?.sourceId !== undefined ? { sourceName: row.sourceId } : {}),
        ...(input.publishedAt === undefined && row?.publishedAt !== undefined ? { publishedAt: row.publishedAt } : {}),
        now: new Date().toISOString(),
        existing: handoffStore.getByEventKey(monkeyHandoffEventKeyOf(handoffId))
      })
      if (write === undefined) return
      await self.upsertMonkeyHandoff(write)
    },
    newsPushMagnitudeOf: createNewsPushMagnitudeOf(() => storeOf() as never),
    magnitudeOf: createNewsDetailMagnitudeOf(() => storeOf() as never),
    onSignalsQueued: newsSentimentEscalationHandoff(() => storeOf() as never, () => new Date().toISOString())
  }
}

/** 源开关变化时由装配处调它：重算广场热点那条 30 分钟调度的启停。 */
export async function syncIntelligenceSquareHotTopics(): Promise<void> {
  await configuredSelf?.squareHotTopicsJob?.sync()
}

export function configuredNewsRetentionStore(): Pick<NewsSentimentStore, 'purgeBefore'> | undefined {
  return testInput?.newsStore?.() ?? configuredSelf?.newsStore()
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
    // 延迟代理：configure 期属性读取会抛 analysis-repository-unavailable，改成调用时现取。
    get triggerOf() { return repository.triggerOf },
    get latestNewsSentimentByStoryKey() { return repository.latestNewsSentimentByStoryKey }
  }
}

export function configuredIntelligenceRuntime(): IntelligenceResolvedRuntime | undefined {
  const ports = configuredPorts ?? testInput?.ports
  const self = configuredSelf
  const test = testInput
  if (ports === undefined && self === undefined && test === undefined) return undefined
  const testOwn = test?.ownData
  const selfReads = self?.reads
  const resolvedRepository = testOwn?.repository ?? repositoryOf(ports?.analysisRepository)
  if (resolvedRepository === undefined) return undefined
  const lookup = <T>(capabilityId: string): T | undefined => ports?.readPorts?.get<T>(capabilityId)
  const marketWatch = lookup<MarketWatchReadPort>('market-watch')
  const derivatives = lookup<DerivativesReadPort>('derivatives')
  const fundsLedger = lookup<FundsLedgerReadPort>('funds-ledger')
  const sentimentPort = lookup<Partial<SentimentLegService>>('sentiment')
  const eventWatch = lookup<EventWatchReadPort>('event-watch')
  const macroResearch = lookup<MacroResearchReadPort>('macro-research')
  const macroDomain = test?.macroDomain ?? macroResearch?.projectMacroDomain
  const own = {
    listItems: testOwn?.listItems ?? selfReads?.listItems ?? (() => []),
    readItem: testOwn?.readItem ?? selfReads?.readItem,
    listRevisions: testOwn?.listRevisions ?? selfReads?.listRevisions ?? (() => []),
    latestNewsSentiment: testOwn?.latestNewsSentiment ?? selfReads?.latestNewsSentiment ?? (() => undefined),
    queryNewsSentiment: testOwn?.queryNewsSentiment ?? selfReads?.queryNewsSentiment,
    evidence: testOwn?.evidence ?? selfReads?.evidence,
    newsJudgementOf: testOwn?.newsJudgementOf ?? selfReads?.newsJudgementOf,
    getSourceHealth: testOwn?.getSourceHealth ?? selfReads?.getSourceHealth
  }
  const reads: IntelligenceRuntimeReads = {
    listItems: own.listItems,
    ...(own.readItem === undefined ? {} : { readItem: own.readItem }),
    listRevisions: own.listRevisions,
    latestNewsSentiment: own.latestNewsSentiment,
    ...(own.queryNewsSentiment === undefined ? {} : { queryNewsSentiment: own.queryNewsSentiment as never }),
    evidence: own.evidence as never,
    repository: resolvedRepository,
    ...(own.newsJudgementOf === undefined ? {} : { newsJudgementOf: own.newsJudgementOf }),
    ...(own.getSourceHealth === undefined ? {} : { getSourceHealth: own.getSourceHealth }),
    queryCrossAssetSnapshot: marketWatch?.queryCrossAssetSnapshot ?? (async () => undefined),
    ...(marketWatch?.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: marketWatch.getCrossAssetQueryFailure }),
    ...(marketWatch?.queryMarketDivergence === undefined ? {} : { queryMarketDivergence: marketWatch.queryMarketDivergence }),
    funding: fundingOf(derivatives),
    queryCapitalConditionsSnapshot: fundsLedger?.queryCapitalConditionsSnapshot ?? (async () => UNAVAILABLE_CAPITAL),
    sentiment: sentimentOf(sentimentPort),
    ...(eventWatch?.queryMarketCalendarMonth === undefined ? {} : { queryMarketCalendarMonth: eventWatch.queryMarketCalendarMonth }),
    ...(eventWatch?.queryMacroReleases === undefined ? {} : { queryMacroReleases: eventWatch.queryMacroReleases }),
    ...(macroDomain === undefined ? {} : { macroDomain }),
    ...(ports?.log === undefined ? {} : { logDiagnostic: (line: string) => ports.log?.('info', 'intelligence-analysis-diagnostic', { line }) }),
    ...(ports?.webEvidence === undefined ? {} : { webEvidence: ports.webEvidence })
  }
  return {
    productId: ports?.productId ?? test?.ports?.productId ?? '',
    now: ports?.now ?? (() => new Date().toISOString()),
    idFactory: test?.idFactory ?? ports?.newId ?? (() => `es-${Date.now().toString(36)}`),
    schemaVersion: test?.schemaVersion ?? MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: test?.policyVersion ?? 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads
  }
}
