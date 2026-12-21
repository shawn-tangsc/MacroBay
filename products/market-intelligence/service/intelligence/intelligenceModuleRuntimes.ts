import {
  createBinanceLongShortRatioRead, createFuturesCrowdingCollector, createFuturesCrowdingRead,
  createFuturesCrowdingReader, createFuturesCrowdingSqliteStore, createCockpitRuntime,
  createCockpitExtrasQuery, FUTURES_CROWDING_FRESHNESS_MS, futuresCrowdingStoragePolicy,
  configureDerivativesReadPorts
} from '@capabilities/derivatives'
import { configureFundsLedgerReadPorts } from '@capabilities/funds-ledger'
import { emitProductIpcEvent } from '@platform/desktop/ipc/productIpcEventBridge'
import { registerAgentHallWorkLogWiring } from '@platform/agent-hall/runtime/workLogWiring'
import { analysisRunStallPolicy } from '@platform/ai/analysis-run/run/staleness'
import { zeroXRouterSourcePolicy } from '@capabilities/data-sources'
import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import { createIntelligenceArchiveService, createIntelligenceReplayService } from '@capabilities/data-sources'
import { createIntelligenceSourcesService } from './intelligenceModuleStores'
import {
  createMarketIntelligencePublicQueryService,
  intelligenceSourceCoveragePolicy
} from '../../public-query/publicQueryService'
import { queryFearGreedSnapshot } from '@capabilities/sentiment'
import { setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { createMarketAnalysisSettingsJsonStorage, createMarketAnalysisSettingsStore } from '@platform/settings/store/marketAnalysisSettingsStore'
import { createMarketAnalysisSettingsService } from '@platform/settings/store/marketAnalysisSettingsService'
import { createAnalysisWebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidenceLookup'
import { registerAnalysisRepository } from '@platform/ai/analysis-run/store/analysisRepositoryRuntime'
import { configureIntelligenceReadPorts, createNewsDetailMagnitudeOf, createNewsPushMagnitudeOf } from '@capabilities/intelligence'
import { registerMarketAnalysisRuntime } from '../../jobs/registerMarketAnalysisRuntime'
import { createModelNetworkReadinessGate } from '@platform/ai/analysis-run/run/modelNetworkReadiness'
import { INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB, INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB, enqueueIntelligencePipelineJobs, intelligenceDataChangedTarget, registerIntelligenceDataChangedEvents, registerIntelligenceJobs } from '@capabilities/data-sources'
import { createWorkLogNewsJudgement, rebuildNewsSentimentStorage, setNewsSentimentAnalysisPorts, createNewsSentimentAnalysisPorts, createNewsAnalysisBaselineStore, newsAnalysisBaselinePolicy, setNewsSentimentAnalysisTrigger, setNewsSentimentEscalationTrigger, newsSentimentEventTriggers, createNewsSentimentSignalQuery, newsSentimentEscalationHandoff, newsSentimentSignalReaders } from '@capabilities/intelligence'
import { INTELLIGENCE_PRODUCT_ID } from './intelligenceModuleContracts'

import { getSource } from '@capabilities/data-sources/browser'
import { agentRoles } from '../../catalogs/agentRoleCatalog'
import { readStablecoinRefreshState, stablecoinRefreshLogMessage } from '@capabilities/funds-ledger'
import type { IntelligencePipeline } from '@capabilities/data-sources'
import type { createIntelligenceTranslationService } from '@capabilities/data-sources'
import type { createStructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { RawRecordStore } from '@capabilities/data-sources'
import type { SourceProfileStore } from '@capabilities/data-sources'
import type { IntelligenceCredentialStore } from '@capabilities/data-sources'
import type { createCapitalConditionsSourceIntegration } from '@capabilities/funds-ledger'
import type { createCapitalConditionsSnapshotQueryService } from '@capabilities/funds-ledger'
import type { createEtfCurrentStateRefreshService } from '@capabilities/funds-ledger'
import type {
  createFundingRateHistoryRefreshService, createOpenInterestRefreshService, FundingRateHistoryStore,
  PerpetualPositioningStore, CockpitRemoteRequest
} from '@capabilities/derivatives'
import type { createSourceRequestGovernanceQueue } from '@capabilities/data-sources'
import type { ManagedWorkerRuntime } from '@platform/jobs'
import type { IntelligenceModulePlatformHooks } from './intelligenceModuleContracts'
import type { createIntelligenceNewsSentiment } from './intelligenceModuleNewsSentiment'

/**
 * `intelligenceModule` 的运行时与作业注册（拆分 M5，2026-11-15，**只搬不改**）。
 *
 * 这一段是「装配完跑起来」的那半：归档、重放、三个作业的注册、数据变更事件、公共查询、
 * 分析运行时、来源服务，以及读者重建舆情库那条闭包。三件必须留在这里而不是搬走：
 *
 * 1. **注册副作用**：`registerIntelligenceJobs` 必须在启动链之前跑（晚一步就会入队一个没有
 *    handler 的定义 → `Unknown job handler`），所以工厂的调用点位置不许动；
 * 2. **`intelligenceJobDeps` 按引用传递**：重建会换掉 `newsSentiment` 那两件，已注册的 handler
 *    必须看到新的（二次注册会抛），所以它是可变对象、被重建闭包原地改写；
 * 3. **公共查询的 `setNewsSentimentQuery`**：重建后同一处重新接线，两个出口不能各说各话。
 *
 * 与搬出来之前相比，**唯一差异是入参解构**：原先读闭包里的 `shellTimeZone`（现传 `timeZone` thunk）
 * 与模块常量 `PRODUCT_ID`（现用它的唯一定义名 `INTELLIGENCE_PRODUCT_ID`），其余逐字相同。
 */
export function createIntelligenceRuntimes(input: {
  jobRuntime: JobRuntime
  dataDir: string
  timeZone: () => string
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  pipeline: IntelligencePipeline
  rawRecordStore: RawRecordStore
  translationService: ReturnType<typeof createIntelligenceTranslationService>
  capitalConditions: ReturnType<typeof createCapitalConditionsSourceIntegration>
  capitalConditionsQuery: ReturnType<typeof createCapitalConditionsSnapshotQueryService>
  fundingRateHistoryStore: FundingRateHistoryStore
  perpetualPositioningStore: PerpetualPositioningStore
  etfCurrentStateRefresh: ReturnType<typeof createEtfCurrentStateRefreshService>
  fundingRateHistoryRefresh: ReturnType<typeof createFundingRateHistoryRefreshService>
  openInterestWithSignals: ReturnType<typeof createOpenInterestRefreshService>
  newsSentiment: ReturnType<typeof createIntelligenceNewsSentiment>
  profileStore: SourceProfileStore
  workerRuntime: ManagedWorkerRuntime
  structuredModelInvocation: ReturnType<typeof createStructuredModelInvocationService>
  credentialStore: IntelligenceCredentialStore
  requestGovernanceQueue: ReturnType<typeof createSourceRequestGovernanceQueue>
  /** 殿写入（辰龙）：装配层传进来的写入口；写失败只记日志，不影响结论。 */
  recordDragonHall?: import('../../analysis-runtime/analysisRuntimeDeps').AnalysisRuntimeDeps['recordDragonHall']
  /** 标准表写库失败的四态读口（写入层）；没绑定就不出现写失败字段。 */
  readStandardWriteFailures?: () => import('@capabilities/event-watch').SourceWriteFailureView | undefined
  hooks: IntelligenceModulePlatformHooks
}) {
  const {
    jobRuntime, dataDir, timeZone, getAppLanguage, pipeline, rawRecordStore, translationService,
    capitalConditions, capitalConditionsQuery, fundingRateHistoryStore, perpetualPositioningStore,
    etfCurrentStateRefresh, fundingRateHistoryRefresh, openInterestWithSignals, newsSentiment, profileStore, workerRuntime,
    credentialStore, requestGovernanceQueue, structuredModelInvocation, hooks, readStandardWriteFailures
  } = input
  const {
    newsSentimentExposure, assembleNewsSentiment, newsSentimentFilePath, newsSentimentStore,
    newsSentimentEnrichment, newsSentimentScoring
  } = newsSentiment
  const archiveService = createIntelligenceArchiveService({
    rawRecordStore,
    archiveBaseDir: join(dataDir, 'intelligence-archive'),
    compactTranslationRecords: async (retentionMode) => {
      const result = await translationService.compactDerivedRecords({ retentionMode })
      return result.removedCount
    }
  })
  const replayService = createIntelligenceReplayService({
    pipeline,
    // 回放是**用户动作**（设置页里点回放）：不受启动静默窗限制。
    enqueueJob: async (jobId, payload) => {
      await jobRuntime.enqueueDefinition({
        id: `${jobId}:${String(payload.sourceId ?? 'global')}:${Date.now()}`,
        owner: 'product',
        productId: INTELLIGENCE_PRODUCT_ID,
        handlerId: jobId,
        title: `Intelligence ${jobId.split('.').pop()}`,
        trigger: { kind: 'manual' },
        payload
      }, { bypassStartupQuiet: true })
    }
  })

  // Passed by reference on purpose: a rebuild swaps the services, and the registered handlers
  // must see the new ones without being re-registered (a second registration throws).
  let intelligenceNewsSentimentDeps = newsSentimentEnrichment && newsSentimentScoring
    ? { enrichItems: newsSentimentEnrichment.enrichItems, scoreItems: newsSentimentScoring.scoreItems }
    : undefined
  const intelligenceJobDeps: Parameters<typeof registerIntelligenceJobs>[1] = {
    pipeline,
    // 回捞要先量队列长度：它读的就是采集写进来的那张原始记录表，与归一化同一份。
    rawRecordStore,
    archiveService,
    replayService,
    translationService,
    productId: INTELLIGENCE_PRODUCT_ID,
    roleNameOf: (actorKey, language) => {
      const role = agentRoles.find((candidate) => candidate.agentId === actorKey)
      return role === undefined ? undefined : language === 'en-US' ? role.en : role.zh
    },
    sourceDefinitionOf: getSource,
    get newsSentiment() { return intelligenceNewsSentimentDeps },
    capitalConditions: {
      refresh: () => capitalConditions.refresh(),
      describeRefresh: (refreshed) => ({
        level: readStablecoinRefreshState(refreshed) === 'unavailable' ? 'warn' : 'info',
        message: stablecoinRefreshLogMessage(refreshed)
      })
    },
    etfFlowHistory: etfCurrentStateRefresh,
    fundingRateHistory: fundingRateHistoryRefresh,
    openInterest: openInterestWithSignals
  }
  registerIntelligenceJobs(jobRuntime, intelligenceJobDeps)
  /* 采集写了库 → 发一条 `intelligence.dataChanged`（形状见合同，映射在 `jobs/dataChangedJobMap.ts`）。 */
  registerIntelligenceDataChangedEvents(INTELLIGENCE_PRODUCT_ID, { resolveTarget: intelligenceDataChangedTarget })
  // Judgments are event-driven: normalize only sends the items it just created. A cleared
  // database, a partial write failure, or a settings change leaves older admitted items with no
  // current row and no event to bring them back. One idempotent pass per start reconciles them
  // from title and summary; the score service skips anything already current and caps the pass.
  if (newsSentimentStore) {
    void enqueueIntelligencePipelineJobs(
      jobRuntime,
      [INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB, INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB],
      { limit: 500 },
      { productId: INTELLIGENCE_PRODUCT_ID, titleOf: (handlerId) => `Intelligence ${handlerId.split('.').pop() ?? handlerId}` }
    ).catch(() => undefined)
  }
  /*
   * 合约拥挤度三项的读取器（2026-12-07）：多空比与清算地图按需读 0xRouter，
   * 只进图、不进六问快照。凭据与 fetch 都取自这台机器的配置——没配就是不再往下走一步。
   */
  /**
   * 0xRouter 的凭据与传输只建一份：合约拥挤度三项与驾驶舱九段是**同一个源项、同一条代理判定**。
   * 各建一份的后果是「采集器认为配了、看板认为没配」——真机上就是这样整行不渲染的。
   */
  const zeroXRouterApiKey = async (): Promise<string> => {
    const profile = await profileStore.resolveProfile(zeroXRouterSourcePolicy.sourceId)
    const credential = profile.credentialRef ? await credentialStore.getByRef(profile.credentialRef as never) : null
    return credential?.apiKey ?? ''
  }
  const zeroXRouterRequest: CockpitRemoteRequest = async ({ url, apiKey, maximumBodyBytes }) => {
    if (apiKey === '') return { ok: false as const, reason: 'credential-not-configured' }
    const platformFetch = hooks?.platformFetch as unknown as typeof fetch | undefined
    if (platformFetch === undefined) return { ok: false as const, reason: 'fetch-unavailable' }
    try {
      const response = await platformFetch(url, { headers: { 'X-My-Token': apiKey, accept: 'application/json' } })
      if (!response.ok) return { ok: false as const, reason: `http-${response.status}` }
      const body = await response.text()
      // 足迹图一次约 1.78MB、鲸鱼快照约 521KB：默认给 4MB 上限，超了按读不到处理
      // （不截断——截断的 JSON 解析不出来）。个别端点自带更紧的预算。
      if (body.length > (maximumBodyBytes ?? 4 * 1024 * 1024)) return { ok: false as const, reason: 'response-too-large' }
      return { ok: true as const, body }
    } catch {
      return { ok: false as const, reason: 'request-failed' }
    }
  }
  const futuresCrowdingRead = createFuturesCrowdingRead({
    /* 失败必须落到 app.log：`console.log` 只在终端里，读者/我们事后都查不到（2026-12-07 真机：
       「多空比/成交密集带这次没读到」，日志里一条 marker 都没有，就是因为走的是 console）。 */
    ...(hooks?.log === undefined ? {} : {
      log: (entry) => hooks!.log!('warn', entry.marker, {
        endpoint: entry.endpoint, reasonCode: entry.reasonCode,
        ...(entry.detail === undefined ? {} : { detail: entry.detail })
      })
    }),
    /* 与 0xRouter 采集器读同一对 profile + credential：看板不能与采集器各判一套「配没配」。 */
    getApiKey: zeroXRouterApiKey,
    request: zeroXRouterRequest
  })
  /**
   * 落库（2026-12-07 用户拍板）：三张表放进自己的 sqlite 文件，采集交给下面那台 collector。
   * 打不开就当没有这张库——界面会退回现取，不会因为一个可选能力打不开而整卡不渲染。
   */
  let futuresCrowdingStore: ReturnType<typeof createFuturesCrowdingSqliteStore> | undefined
  try {
    // 与持仓共用一个库文件（架构师：另开文件会让事务与清理各说各话）。
    futuresCrowdingStore = createFuturesCrowdingSqliteStore(join(dataDir, futuresCrowdingStoragePolicy.databaseFileName))
    const pruned = futuresCrowdingStore.prune(Date.now() - futuresCrowdingStoragePolicy.retentionDays * 24 * 60 * 60 * 1_000)
    if (pruned.ratioRows > 0 || pruned.snapshotBuckets > 0) {
      hooks?.log?.('info', 'MI_FUTURES_CROWDING_PRUNED', pruned)
    }
  } catch (error) {
    // 打不开库不能安静：这一条会让「库命中零请求」直接失效，退回每次都现取（然后撞 429）。
    hooks?.log?.('warn', 'MI_FUTURES_CROWDING_STORE_UNAVAILABLE', { reason: String(error).slice(0, 200) })
    futuresCrowdingStore = undefined
  }

  /**
   * 三项共用一个 0xRouter 凭据，所以开关按源项读：
   * 足迹图还没有自己的源项，借多空比那格（与看板那两行同一条代理判定，注释同一句）。
   */
  const futuresCrowdingSourceOf = (kind: 'ratio' | 'footprint' | 'liquidation'): string =>
    kind === 'liquidation' ? '0xrouter-futures-liquidation-map' : '0xrouter-futures-long-short-ratio'
  /**
   * 驾驶舱这一条（2026-12-08）：库、九条取数、六张表采集、读口一次建好。
   * 组装细节在 `cockpit/cockpitRuntime.ts`——装配根只负责把件递给它。
   */
  const cockpitRuntime = createCockpitRuntime({
    dataDir,
    apiKey: zeroXRouterApiKey,
    request: zeroXRouterRequest,
    positioning: perpetualPositioningStore,
    ...(futuresCrowdingStore === undefined ? {} : { ratioStore: futuresCrowdingStore }),
    fundingStore: fundingRateHistoryStore,
    /* 恐惧贪婪是日频、36 小时新鲜度：读既有库，读不到就整段缺口（不换回别的指标顶替）。 */
    sentiment: async ({ asOf }) => {
      const read = queryFearGreedSnapshot({ asOf, pipeline })
      return read.state === 'available' ? { score: read.score, asOf: read.observedAt } : undefined
    },
    ...(hooks?.log === undefined ? {} : { log: hooks.log })
  })

  const futuresCrowdingCollector = futuresCrowdingStore === undefined ? undefined : createFuturesCrowdingCollector({
    jobRuntime: jobRuntime as never,
    read: futuresCrowdingRead,
    store: futuresCrowdingStore,
    isEnabled: async (kind) => {
      try {
        const profile = await profileStore.resolveProfile(futuresCrowdingSourceOf(kind) as never)
        return profile.enabled === true
      } catch { return false }
    },
    ...(cockpitRuntime.collector === undefined ? {} : { cockpit: { collect: (input) => cockpitRuntime.collector!.collect(input) } }),
    ...(hooks?.log === undefined ? {} : { log: hooks.log })
  })
  /**
   * 库优先读路径（2026-12-07）：库新鲜（<= 2 小时）直接答、零请求；过期或空才现取并回写。
   * 没建出库时退回现取——一个可选能力打不开，不该让整行消失。
   */
  /**
   * 多空比首选币安直连（2026-12-07 用户定）：公开接口、无密钥、不计 0xRouter 额度；
   * 它在时 0xRouter 每小时只剩足迹 2 + 清算 2 = 4 次。币安失败才回退 0xRouter 那三条，回退不改选择。
   */
  const binanceRatioRead = hooks?.platformFetch === undefined ? undefined : createBinanceLongShortRatioRead({
    request: async ({ url }) => {
      try {
        const response = await (hooks.platformFetch as unknown as typeof fetch)(url, { headers: { accept: 'application/json' } })
        if (!response.ok) return { ok: false as const, reason: `http-${response.status}` }
        return { ok: true as const, body: await response.text() }
      } catch { return { ok: false as const, reason: 'request-failed' } }
    }
  })
  const futuresCrowdingReader = futuresCrowdingStore === undefined ? undefined : createFuturesCrowdingReader({
    read: futuresCrowdingRead,
    store: futuresCrowdingStore,
    ...(binanceRatioRead === undefined ? {} : { ratioPrimary: (queryInput) => binanceRatioRead.ratios(queryInput) })
  })
  // 启动时对一次表：读者关掉的项不该还挂着作业。
  void futuresCrowdingCollector?.sync()

  /**
   * 分析侧那份「只读库」的快照：与图同一份库、同一个新鲜度常量，**不现取**。
   * 过期或空就返回 empty/unavailable，由投影记 caveat（不许在分析里临时补一份新数据）。
   */
  const queryFuturesCrowdingSnapshot = futuresCrowdingStore === undefined
    ? undefined
    : async ({ asOf }: { asOf: string }) => {
        const [btc, eth, footBtc, footEth] = await Promise.all([
          futuresCrowdingStore.readRatioSeries({ asset: 'btc', asOf, windowMs: 7 * 24 * 3_600_000 }),
          futuresCrowdingStore.readRatioSeries({ asset: 'eth', asOf, windowMs: 7 * 24 * 3_600_000 }),
          futuresCrowdingStore.readFootprint({ asset: 'btc', asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.footprint }),
          futuresCrowdingStore.readFootprint({ asset: 'eth', asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.footprint })
        ])
        if (btc.state === 'unavailable' || eth.state === 'unavailable'
          || footBtc.state === 'unavailable' || footEth.state === 'unavailable') {
          return { state: 'unavailable' as const }
        }
        const latestOf = (value: typeof btc): { observedAt: string; topPositions: number; topAccounts: number; allAccounts: number } | undefined => {
          if (value.state !== 'available') return undefined
          const last = value.value.at(-1)
          return last === undefined ? undefined : {
            observedAt: new Date(last.bucketMs).toISOString(),
            topPositions: last.topPositions, topAccounts: last.topAccounts, allAccounts: last.allAccounts
          }
        }
        const densest = (value: typeof footBtc): { lowPrice: number; highPrice: number; sharePercent: number } | undefined => {
          if (value.state !== 'available' || value.value.bands.length === 0) return undefined
          const total = value.value.bands.reduce((sum, band) => sum + band.buyBase + band.sellBase, 0)
          if (!(total > 0)) return undefined
          const top = value.value.bands.reduce((best, band) => (band.buyBase + band.sellBase > best.buyBase + best.sellBase ? band : best))
          return {
            lowPrice: top.lowPrice, highPrice: top.highPrice,
            sharePercent: ((top.buyBase + top.sellBase) / total) * 100
          }
        }
        const ratios = { ...(latestOf(btc) === undefined ? {} : { btc: latestOf(btc)! }), ...(latestOf(eth) === undefined ? {} : { eth: latestOf(eth)! }) }
        const footprint = { ...(densest(footBtc) === undefined ? {} : { btc: densest(footBtc)! }), ...(densest(footEth) === undefined ? {} : { eth: densest(footEth)! }) }
        if (Object.keys(ratios).length === 0 && Object.keys(footprint).length === 0) return { state: 'empty' as const }
        return {
          state: 'available' as const,
          ...(Object.keys(ratios).length === 0 ? {} : { ratios }),
          ...(Object.keys(footprint).length === 0 ? {} : { footprint })
        }
      }

  const cockpitExtrasQuery = createCockpitExtrasQuery(cockpitRuntime.store)
  const publicQueryService = createMarketIntelligencePublicQueryService({
    pipeline, capitalConditionsQuery, fundingRateHistoryStore, perpetualPositioningStore,
    ...(queryFuturesCrowdingSnapshot === undefined ? {} : { futuresCrowdingSnapshot: queryFuturesCrowdingSnapshot }),
    ...(cockpitRuntime.read === undefined ? {} : { cockpitReadings: cockpitRuntime.read }),
    ...(cockpitExtrasQuery === undefined ? {} : { cockpitExtras: cockpitExtrasQuery }),
    futuresCrowding: {
      // 库命中零请求；过期或空才落到 0xRouter。
      ratios: (queryInput) => (futuresCrowdingReader ?? futuresCrowdingRead).ratios(queryInput),
      liquidationMap: (queryInput) => (futuresCrowdingReader ?? futuresCrowdingRead).liquidationMap(queryInput),
      footprint: (queryInput) => (futuresCrowdingReader ?? futuresCrowdingRead).footprint(queryInput)
    }
  })
  // derivatives 公开查询 IPC 已由统一端口 `configureDerivativesRuntime(ports)` 自注册；这里把
  // 进程内读口绑到同一份 store/服务上。handler 每次请求延迟取绑定，绑定早于/晚于自注册都成立。
  configureDerivativesReadPorts({
    fundingRateHistoryStore: input.fundingRateHistoryStore,
    perpetualPositioningStore: input.perpetualPositioningStore,
    hasFuturesCrowding: () => publicQueryService.hasFuturesCrowding?.() ?? false,
    ...(queryFuturesCrowdingSnapshot === undefined ? {} : { queryFuturesCrowdingSnapshot }),
    ...(publicQueryService.queryCockpitReadings === undefined ? {} : { queryCockpitReadings: publicQueryService.queryCockpitReadings }),
    ...(publicQueryService.queryCockpitExtras === undefined ? {} : { queryCockpitExtras: publicQueryService.queryCockpitExtras }),
    queryLongShortRatio: publicQueryService.queryLongShortRatio,
    queryLiquidationMapReference: publicQueryService.queryLiquidationMapReference,
    queryFootprintDensity: publicQueryService.queryFootprintDensity
  })
  // funds-ledger / intelligence 的进程内读口同样晚绑定到这一份服务；其他能力经统一 readPorts
  // 取它们时不再落回未配置占位。
  configureFundsLedgerReadPorts({ capitalConditionsQuery })
  configureIntelligenceReadPorts({
    pipeline,
    sourceCoveragePolicy: intelligenceSourceCoveragePolicy
  })
  // The divergence card asks whether the day's news was priced; that needs the same scored
  // headlines the news page and the analysis read, not the sentiment aggregate (which only
  // exists for market-wide scopes).
  const syncNewsSentimentPublicQuery = (): void => {
    const query = newsSentimentExposure.query
    publicQueryService.setNewsSentimentQuery(query ? { query: (input) => query.query(input) } : undefined)
  }
  syncNewsSentimentPublicQuery()
  // 读者主动重建：库正常 → 清空重抓；库打不开 → 先隔离现场、再建新库，并把新服务接回所有出口。
  newsSentimentExposure.rebuildStorage = () => {
    const existing = newsSentimentExposure.store
    if (existing) {
      existing.clearAll()
      return {}
    }
    const rebuilt = rebuildNewsSentimentStorage(newsSentimentFilePath)
    const pieces = assembleNewsSentiment(rebuilt.store)
    newsSentimentExposure.store = rebuilt.store
    newsSentimentExposure.enrichment = pieces.enrichment
    newsSentimentExposure.scoring = pieces.scoring
    newsSentimentExposure.query = pieces.query
    intelligenceNewsSentimentDeps = {
      enrichItems: pieces.enrichment.enrichItems,
      scoreItems: pieces.scoring.scoreItems
    }
    syncNewsSentimentPublicQuery()
    return rebuilt.quarantinedCopy ? { quarantinedCopy: rebuilt.quarantinedCopy } : {}
  }
  const marketAnalysisSettingsService = createMarketAnalysisSettingsService({
    store: createMarketAnalysisSettingsStore(
      createMarketAnalysisSettingsJsonStorage(join(dataDir, 'intelligence-analysis-settings.json'))
    ),
    now: () => new Date().toISOString()
  })
  // 启动窗口的网络就绪门：启动引导阶段由 `createIntelligenceStartup` 调一次 `start()`，
  // 启动窗口内排队的运行经编排器等它。**只覆盖启动窗口，不是网络抖动的通用兜底**。
  const modelNetworkReadiness = createModelNetworkReadinessGate({
    getProviderState: hooks?.getProviderState ?? (async () => ({ providers: [] })),
    fetch: hooks?.platformFetch as unknown as typeof fetch,
    ...(hooks?.log ? { log: hooks.log } : {})
  })
  /* 冷启动基线库：单独一个文件、只存一行「什么时候打开的自动分析」，首次扫描才写。 */
  let newsAnalysisBaseline: ReturnType<typeof createNewsAnalysisBaselineStore> | undefined
  try {
    newsAnalysisBaseline = createNewsAnalysisBaselineStore(join(dataDir, newsAnalysisBaselinePolicy.fileName))
  } catch {
    // 打不开就是没有基线：新闻闸把每条判成「还没启用」并各记一行，可见可查，不花额度。
    newsAnalysisBaseline = undefined
  }
  setAnalysisDiagnosticLog(hooks?.log)
  // 殿行的「结果」在评分库，写点只有分析库句柄：读口在这里构造、把值递进去（见 workLogNewsJudgementInjection）。
  const newsJudgementOf = createWorkLogNewsJudgement({ storeOf: () => newsSentimentExposure.store, ...(hooks?.log === undefined ? {} : { log: hooks.log }) })
  const marketAnalysisRuntime = registerMarketAnalysisRuntime({
    jobRuntime,
    newsPushMagnitudeOf: createNewsPushMagnitudeOf(() => newsSentimentExposure.store), magnitudeOf: createNewsDetailMagnitudeOf(() => newsSentimentExposure.store),
    newsJudgementOf,
    newsStore: () => newsSentimentExposure.store,
    ...(newsSentimentExposure.enrichment === undefined ? {} : { newsBodyEnrichment: { enrichItems: newsSentimentExposure.enrichment.enrichItems } }), // 正文缺失时现场取
    ...(input.recordDragonHall === undefined ? {} : { recordDragonHall: input.recordDragonHall }),
    // 开盘时刻按设置的读者时区换算（唯一提供者）。
    timeZone: timeZone,
    pipeline,
    publicQueryService,
    structuredModelInvocation,
    settingsService: marketAnalysisSettingsService,
    getAppLanguage,
    // 重点舆情进分析：与「Key sentiment」卡读的是同一个查询，窗口由分析运行时决定。
    // 动态读出口：库重建后不必重启分析运行时。库打不开时抛错，分析把这一域记成
    // `news-sentiment-unavailable`（与原先「没有读取器」同一条缺口，不是「没有舆情」）。
    newsSentimentQuery: {
      query: async (input) => {
        const query = newsSentimentExposure.query
        // 打不开时把**原因**带出去（版本比当前新 / 损坏已隔离 / 打不开），界面按它分三种说法。
        // 前缀保持 `news-sentiment-storage-unavailable`：分析侧按包含匹配认这一族。
        if (!query) throw new Error(`news-sentiment-storage-unavailable:${newsSentimentExposure.storageReason ?? 'unavailable'}`)
        return query.query(input)
      }
    },
    // 触发判定要单独问「这一条判过没有、判成什么」，窗口查询答不了。同样动态读出口：
    // 库重建后不必重启分析运行时；库打不开时返回 undefined，严重度停在「还没判」。
    latestNewsSentiment: (itemId, asOf) => newsSentimentExposure.store?.getLatestSentiment(itemId, asOf),
    // 模块闸读的那一份：按账本行的归并键取这条新闻的最新判定（不按组取）。
    latestNewsSentimentByStoryKey: (storyKey, asOf) => newsSentimentExposure.store?.getLatestSentimentByStoryKey(storyKey, asOf),
    newsBodyOf: (itemId) => newsSentimentExposure.store?.getDocument(itemId)?.bodyText,
    escalationByItemId: itemId => newsSentimentExposure.store?.escalations.get(itemId),
    ...(newsAnalysisBaseline === undefined ? {} : { newsAnalysisBaseline }),
    onSignalsQueued: newsSentimentEscalationHandoff(() => newsSentimentExposure.store, () => new Date().toISOString()),
    ...(hooks?.submitNotification ? { submitNotification: hooks.submitNotification } : {}),
    // 冻结前联网取证（A 方案）：平台搜索口的透传。没接就没有这一步，接了才真出网。
    ...(hooks?.searchWeb === undefined ? {} : {
      webEvidence: {
        lookup: createAnalysisWebEvidenceLookup({
          searchWeb: hooks.searchWeb,
          ...(hooks.isWebSearchProviderReady === undefined ? {} : { isProviderReady: hooks.isWebSearchProviderReady })
        }),
        now: () => new Date().toISOString()
      }
    }),
    networkReadiness: modelNetworkReadiness,
    dataDir
  })
  registerAnalysisRepository(marketAnalysisRuntime.repository)
  /* 卡片读口在这里挂上：分析库就在上面这一句建出来，读口是晚绑定的，挂点在创建处。 */
  // 殿的两处实时接线（写者叫醒 + 进程内活动）：平台机制，阈值与运行状态读口由装配注入。
  registerAgentHallWorkLogWiring({
    stalledAfterMs: analysisRunStallPolicy.stalledAfterMs,
    getRun: (runId) => marketAnalysisRuntime.repository.getRun(runId)
  })
  setNewsSentimentAnalysisPorts(createNewsSentimentAnalysisPorts(marketAnalysisRuntime.repository))
  // 事件驱动（用户 2026-12-02）：判定落库即把这条新闻说成信号交给同一入口；15 分钟扫描降级为捞漏。
  // 判据仍是 decideNewsSentimentTrigger 那一份，去重按 story 键。
  const newsEventTriggers = newsSentimentEventTriggers({
    requestAnalysis: request => marketAnalysisRuntime.requestSignalAnalysis(request),
    enabledAt: () => newsAnalysisBaseline?.read(),
    markEscalationHandled: (itemId, at) => newsSentimentExposure.store?.escalations.markHandled(itemId, at),
    log: line => hooks?.log?.('info', String(line.marker), line)
  })
  setNewsSentimentAnalysisTrigger(newsEventTriggers.analysis)
  setNewsSentimentEscalationTrigger(newsEventTriggers.escalation)
  /* 舆情这条腿：把「强到值得分析」的新闻喂进信号列表；闸不在这里，判据仍只有策略那一份。 */
  publicQueryService.addModuleSignalProducer(createNewsSentimentSignalQuery({
    // 判定行与待升级行两个读口：同一张库、同一条「库打不开就抛」的规矩，抽在 readers 一处。
    ...newsSentimentSignalReaders(() => newsSentimentExposure.store),
    /* 冷启动基线：第一次扫描那一刻就是「什么时候打开的」。 */
    readBaseline: () => newsAnalysisBaseline?.read() ?? newsAnalysisBaseline?.init(new Date().toISOString())
  }))
  const sourcesService = createIntelligenceSourcesService({
    profileStore,
    pipeline,
    jobRuntime,
    workerRuntime,
    replayService,
    capitalConditions,
    credentialStore,
    onCalendarEnabledChanged: hooks?.onCalendarEnabledChanged,
    onSourceEnabledChanged: async (sourceId) => {
      await hooks?.onSourceEnabledChanged?.(sourceId)
      // 币安广场源开关 → 热门话题那条 30 分钟调度：开则注册、关则注销（读者关掉站点就不该还有窗口）。
      if (sourceId === 'binance-square-news') await input.newsSentiment?.squareHotTopics?.sync()
    },
    requestGovernanceQueue,
    ...(hooks?.platformFetch ? { platformFetch: hooks.platformFetch as typeof fetch } : {})
  })
  return {
    archiveService, replayService, publicQueryService, marketAnalysisRuntime, sourcesService, modelNetworkReadiness,
    /* 落库与采集：模块启动对表、设置变更时再 sync；读路径见 publicQueryService 那一侧的库优先。 */
    ...(futuresCrowdingCollector === undefined ? {} : { futuresCrowdingCollector })
  }
}
