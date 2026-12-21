import type { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

import { createPlatformWebSocketFactory } from '@platform/network/platformWebSocket'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { createBinanceCrossAssetClient } from '@capabilities/market-watch'
import type { ClosedBar } from '@capabilities/market-watch'
import { createBinanceCrossAssetStream } from '@capabilities/market-watch'
import { createCrossAssetIndexRuntime } from '@capabilities/market-watch'
import { createCrossAssetRuntime } from '@capabilities/market-watch'
import { createCrossAssetSnapshotQuery } from '@capabilities/market-watch/browser'
import { createCrossAssetSourceConfiguration } from '@capabilities/market-watch/browser'
import { createCrossAssetStore, crossAssetStoragePolicy } from '@capabilities/market-watch'
import { crossAssetPolicy } from '@capabilities/market-watch/browser'
import { attachMarketStateRangeBreakSignals } from '@capabilities/market-watch'
import { attachMarketStateReadingChangeSignals } from '@capabilities/market-watch'
import { createMarketStateRegimeEventStore } from '@capabilities/market-watch'
import { buildRegimeChangeRequest } from '@capabilities/market-watch'
import { analysisSchedulePolicy } from '@capabilities/market-watch/browser'
import { createMarketStateOutsideStateStore } from '@capabilities/market-watch'
import {
  MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY,
  MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY,
  startMarketStateWeeklyRegime,
  type MacroMarketRuntime,
  type SharpMoveLeg
} from '@capabilities/market-watch'
import { createMacroLegSessionOf } from '@capabilities/market-watch/browser'
import { crossAssetReadingPolicy } from '@capabilities/market-watch/browser'
import { readingChangeRuleIds, readingScenarioIds } from '@capabilities/market-watch/browser'
import { attachMarketStateSignals } from '@capabilities/market-watch'
import { notifySourceRefusal } from '@capabilities/market-watch'
import { createSourceRefusalRegistry } from '@capabilities/market-watch/browser'
import type { SourceProfileStore } from '@capabilities/data-sources'
import { configureMarketWatchCrossAssetIpcState, marketWatchIpcConfiguredFor } from '../ipc/marketWatchIpcRuntime'
import { createCrossAssetIpcHandlers } from '../ipc/registerCrossAssetIpc'
import { configureMarketWatchRetentionStores } from '../public-query/marketWatchRetentionPorts'
import { createMacroMarketStore, macroMarketStoragePolicy } from '../macro-market/macroMarketStore'
import { createMacroMarketRuntime } from '../macro-market/macroMarketRuntime'
import { createBinanceXauLive } from '../macro-market/binanceXauLive'
import { createBinanceXauRuntime } from '../macro-market/binanceXauRuntime'
import { createMacroMarketSnapshotQuery } from '../macro-market/macroMarketSnapshotQuery'
import { createDashboardFeedStatusQuery } from '../macro-market/dashboardFeedStatusQuery'
import { parseCrossAssetSnapshot, type CrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import { crossAssetRejected, crossAssetThrew, readCrossAssetFailure, recordCrossAssetFailure } from '../public-query/crossAssetFailureReason'
import type { ModuleSignalQuery } from '../signals/marketStateSignalContracts'

/**
 * 跨资产装配用的产品端口（结构类型）：产品侧 `IntelligenceModule` / `ProductBootstrapDependencies`
 * 满足这些字段即可，能力包不 import 产品。
 */
type CrossAssetWiringDeps = Readonly<{
  jobRuntime: Parameters<typeof startMarketStateWeeklyRegime>[0]['jobRuntime']
  platformFetch?: Parameters<typeof createBinanceCrossAssetClient>[0]['platformFetch']
  getNetworkSettings?: Parameters<typeof createPlatformWebSocketFactory>[0]['getNetworkSettings']
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

type CrossAssetWiringModule = Readonly<{
  macroMarket: Pick<MacroMarketRuntime, 'store'>
  submitNotification?: NonNullable<Parameters<typeof notifySourceRefusal>[0]>
  publicQueryService: Readonly<{
    setCrossAssetQuery: (input: any) => unknown
    addModuleSignalProducer: (producer: any) => unknown
  }>
  marketAnalysisRuntime: Readonly<{
    database: DatabaseSync
    repository: Parameters<typeof startMarketStateWeeklyRegime>[0]['repository'] &
      Readonly<{ latestQueuedReadingScenarioIndex: (triggerKeys: readonly string[]) => number | undefined }>
    requestGroupCorrection: ReturnType<Parameters<typeof startMarketStateWeeklyRegime>[0]['requestGroupCorrection']>
    setCrossAssetQuery: (query: any) => unknown
  }>
}>

/** data-sources 读口提供的跨资产装配端口（只经 `readPorts.get('data-sources')` 取）。 */
type CrossAssetDataSourceReadPort = Readonly<{
  crossAssetProfiles?: Pick<SourceProfileStore, 'getProfile' | 'resolveProfile'>
  requestGovernanceQueue?: Parameters<typeof createBinanceCrossAssetClient>[0]['requestGovernanceQueue']
  sourceCredentials?: Readonly<{ getByRef: Parameters<typeof createCrossAssetIndexRuntime>[0]['getCredential'] }>
}>

/** intelligence 读口提供的来源健康（`getSourceHealth`）；只取本能力需要的两个时间戳。 */
type IntelligenceSourceHealthReadPort = Readonly<{
  getSourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
}>

type SourceHealthReading = Readonly<{ lastSuccessAt?: string; lastFailureAt?: string }>

type CrossAssetWiringLegacyServices = CrossAssetWiringModule & Readonly<{
  crossAssetProfiles: Pick<SourceProfileStore, 'getProfile' | 'resolveProfile'>
  requestGovernanceQueue: Parameters<typeof createBinanceCrossAssetClient>[0]['requestGovernanceQueue']
  sourceCredentials: Readonly<{ getByRef: Parameters<typeof createCrossAssetIndexRuntime>[0]['getCredential'] }>
}>

/**
 * crossAsset 装配对统一端口的收口（§4.1.20.6）。
 *
 * 平台字段与跨能力读口全部从 `CapabilityRuntimePorts` 取（跨能力只经 `readPorts.get(...)`）；
 * 不再接受产品 `IntelligenceModule` 或 `services` 形注入。
 */
export type CrossAssetCapabilityPorts = Readonly<{
  productId: CapabilityRuntimePorts['productId']
  dataDir: CapabilityRuntimePorts['dataDir']
  now: CapabilityRuntimePorts['now']
  newId?: CapabilityRuntimePorts['newId']
  jobRuntime: CapabilityRuntimePorts['jobRuntime']
  platformFetch: CapabilityRuntimePorts['platformFetch']
  getNetworkSettings?: CapabilityRuntimePorts['getNetworkSettings']
  createPlatformWebSocket?: CapabilityRuntimePorts['createPlatformWebSocket']
  log?: CapabilityRuntimePorts['log']
  getTimeZone?: CapabilityRuntimePorts['getTimeZone']
  ipc: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  notifications: Pick<CapabilityRuntimePorts['notifications'], 'submit'>
  readPorts: CapabilityRuntimePorts['readPorts']
  analysisRepository: CapabilityRuntimePorts['analysisRepository']
  analysisCommands?: CapabilityRuntimePorts['analysisCommands']
  openAgentChangeLog?: CapabilityRuntimePorts['openAgentChangeLog']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
}>

type BriefingReadPort = Readonly<{
  installBriefBackfill?: (
    store: NonNullable<ReturnType<typeof createCrossAssetStore>>,
    client: ReturnType<typeof createBinanceCrossAssetClient>
  ) => unknown
}>

type CrossAssetQueryInput = Parameters<ReturnType<typeof createCrossAssetSnapshotQuery>['query']>[0]

/**
 * 跨资产那块装配：源配置、库、Binance 客户端、指数运行时、快照查询、IPC，
 * 以及两个读者（分析上下文 / 预测校验）各自的查询口。
 *
 * 2026-12-21 从产品 `wiring/crossAsset.ts` 迁入 market-watch：产品依赖收成结构端口，
 * 保留期注册移回产品 bootstrap，`productId` 改由调用方传。**只搬家不改行为**：
 * `try/catch` 仍然是吞掉的（库打不开时其余能力照常可用）、注册与装配顺序逐字不动、
 * `register` 必须是采样模式包装过的那一个。
 * 判据：`bootstrap.test.ts` 里「跨资产数据库打开失败时其余路由仍在」那条失败分支 + `seal` 87 条。
 */
/** 判读变化两条规则的触发键：账本里按它们找「上一个已落地判读」。 */
const readingChangeTriggerKeys = Object.freeze([
  `signal.market-state.${readingChangeRuleIds.flip}`,
  `signal.market-state.${readingChangeRuleIds.noMatch}`
])

function wireCrossAsset(input: Readonly<{
  register: ProductIpcRegistrar
  deps: CrossAssetWiringDeps
  intelligenceModule: CrossAssetWiringLegacyServices
  productId: string
  productDataDir: string
  /** 简报回补接线（由调用方注入，避免 market-watch 与 briefing 的入口互相 import）。 */
  installBriefBackfill?: (store: NonNullable<ReturnType<typeof createCrossAssetStore>>, client: ReturnType<typeof createBinanceCrossAssetClient>) => unknown
  /** 读者的显示时区（周档 cron 用它）；缺省按宿主时区。 */
  readerTimeZone?: () => string
}>): Readonly<{
  crossAssetConfiguration: ReturnType<typeof createCrossAssetSourceConfiguration>
  crossAssetStore: ReturnType<typeof createCrossAssetStore> | undefined
  crossAssetRuntime: ReturnType<typeof createCrossAssetRuntime> | undefined
  crossAssetIndexRuntime: ReturnType<typeof createCrossAssetIndexRuntime> | undefined
}> {
  const crossAssetConfiguration = createCrossAssetSourceConfiguration({ profileStore: input.intelligenceModule.crossAssetProfiles })
  let crossAssetStore: ReturnType<typeof createCrossAssetStore> | undefined
  try { crossAssetStore = createCrossAssetStore(join(input.productDataDir, crossAssetStoragePolicy.fileName)) }
  catch { /* Preserve the unavailable feature database; other product capabilities remain usable. */ }
  const crossAssetClient = createBinanceCrossAssetClient({ platformFetch: input.deps.platformFetch ?? (async () => { throw new Error('dependency-unavailable') }), requestGovernanceQueue: input.intelligenceModule.requestGovernanceQueue })
  if (crossAssetStore) input.installBriefBackfill?.(crossAssetStore, crossAssetClient)
  // The real Nasdaq 100 index is collected by its own five-minute job into the same store the Binance
  // proxy writes to: the row prefers the licensed index and falls back to the labelled proxy, and both
  // legs have to be on disk for that choice to be made from data rather than from hope. One store, one
  // connection — two writers of one SQLite file would be a second writer of one table.
  const crossAssetIndexRuntime = crossAssetStore ? createCrossAssetIndexRuntime({
    jobRuntime: input.deps.jobRuntime,
    store: crossAssetStore,
    resolveProfile: sourceId => input.intelligenceModule.crossAssetProfiles.resolveProfile(sourceId),
    getCredential: credentialRef => input.intelligenceModule.sourceCredentials.getByRef(credentialRef),
    onError: (error, sourceId) => {
      // A code, a symbol and nothing else: the failure message names the source, never the URL the key
      // travelled in.
      input.deps.log?.('warn', 'MI_CROSS_ASSET_INDEX_ERROR', { sourceId, symbolCode: crossAssetPolicy.index.symbol, message: String(error).slice(0, 200) })
    },
    /**
     * 真实纳指这条腿被永久拒绝时也通知一次：它只在"指数休市/代理拿不到"时才接手，永远拒绝的话
     * 读者只会看到代理，永远不知道已付费的那条腿其实没在用（用户 2026-11-16）。
     */
    onPermanentRefusal: (symbolCode) => {
      const submit = input.intelligenceModule.submitNotification
      if (submit === undefined) return
      // 与宏观行情那条腿共用一份「被拒品种」清单：一条通知里要能把 DXY 与 USTEC 一起说清，
      // 否则第二个被拒的品种会被「按源 24 小时一条」的去重静默吞掉（2026-12-05 现场）。
      void notifySourceRefusal(submit, { sourceId: crossAssetPolicy.index.sourceId, symbols: [symbolCode] },
        new Date().toISOString(), createSourceRefusalRegistry(input.intelligenceModule.macroMarket.store))
    }
  }) : undefined
  const crossAssetRuntime = crossAssetStore ? createCrossAssetRuntime({
    now: Date.now, store: crossAssetStore, client: crossAssetClient,
    readEnabled: async () => {
      const configuration = await crossAssetConfiguration.read()
      if (configuration.state === 'unknown') throw new Error('configuration-unavailable')
      return configuration.enabled
    },
    // 失败留痕：连不上、续租失败、reconcile 抛错都要有一行，不许静默退回「没人看就停」。
    /**
     * 日志出口（Chief 2026-12-12）：**不许再用 console**——主进程的 stdout 不进 `app.log`，
     * 于是停摆探针、看门狗、连不上一行都看不到（真机 7 小时停采，日志 0 条就是这么来的）。
     * 统一走产品日志（`deps.log` → 平台 appLog），marker 作为 event，其余字段随行落盘。
     */
    log: (line) => {
      const fields: Record<string, unknown> = { message: line.message, ...(line.metadata ?? {}) }
      const marker = typeof fields.marker === 'string' && fields.marker !== '' ? fields.marker : 'MI_CROSS_ASSET_RUNTIME'
      delete fields.marker
      input.deps.log?.(line.level, marker, fields)
    },
    createStream: onState => {
      if (!input.deps.getNetworkSettings) throw new Error('dependency-unavailable')
      return createBinanceCrossAssetStream({ now: Date.now, onState,
        platformWebSocket: createPlatformWebSocketFactory({ getNetworkSettings: input.deps.getNetworkSettings }) })
    }
  }) : undefined
  // 周档作业与启动补跑：领域段在能力包，组合根只传端口（作业注册、排期、补跑一跳）。
  startMarketStateWeeklyRegime({
    jobRuntime: input.deps.jobRuntime,
    repository: input.intelligenceModule.marketAnalysisRuntime.repository,
    requestGroupCorrection: () => input.intelligenceModule.marketAnalysisRuntime.requestGroupCorrection,
    ...(input.readerTimeZone === undefined ? {} : { readerTimeZone: input.readerTimeZone }),
    ...(input.deps.log === undefined ? {} : { log: input.deps.log })
  })
  // 采集不再要求「有人打开面板」：模块启用即由服务侧持有租约（面板只是消费者）。
  // 这一行把监督节拍启起来；失败留痕走模块自己的日志出口。
  crossAssetRuntime?.start()
  const crossAssetQuery = crossAssetStore && crossAssetRuntime ? createCrossAssetSnapshotQuery({
    now: Date.now, store: crossAssetStore, live: crossAssetRuntime.snapshot,
    // The row's leg is chosen from what the licensed feed last managed to do, never from the clock: a
    // closed session is a successful tick and keeps the real index on the row.
    indexFeed: () => crossAssetIndexRuntime?.state() ?? { state: 'pending' },
    // The dollar and gold lines: the very macro store the 市场状态 table's rows are read from, so a
    // chart line and a table cell can never disagree about what the dollar did. Read on every query
    // rather than cached with the analysis — it is another database on another cadence.
    macroSeries: (seriesId, fromMs, toMs) => input.intelligenceModule.macroMarket.store.series(seriesId, fromMs, toMs),
    /**
     * 场次注入（用户 2026-12-13 拍板 B 案；数据由宏观线落 `f95a77b7a`）：美元与黄金周末没有新成交时，
     * 判读按「休市、用最后收盘」处理，而不是当成缺数据。三态里的 `unknown` 由场次实现自己给，
     * cross-asset 只消费——时段常量一行都不写在这里。
     */
    legSessionOf: createMacroLegSessionOf(),
    // 相对强弱换人只在这里判一次（最小差值 + 两拍确认）：图上标记与手机通知同一份结果，
    // 确认不了的那条从这里留痕，不走 console（主进程 stdout 不进 app.log）。
    log: (event, fields) => input.deps.log?.('info', event, { ...(fields ?? {}) })
  }) : undefined
  if (!marketWatchIpcConfiguredFor(input.productId)) {
    const handlers = createCrossAssetIpcHandlers({
      now: Date.now, runtime: crossAssetRuntime, query: crossAssetQuery, configuration: crossAssetConfiguration
    })
    for (const [method, handler] of Object.entries(handlers)) input.register(input.productId, method, handler)
  }
  configureMarketWatchCrossAssetIpcState({
    ...(crossAssetRuntime === undefined ? {} : { runtime: crossAssetRuntime }),
    ...(crossAssetQuery === undefined ? {} : { query: crossAssetQuery }),
    configuration: crossAssetConfiguration,
    now: Date.now
  })
  configureMarketWatchRetentionStores({
    macroStore: input.intelligenceModule.macroMarket.store,
    ...(crossAssetStore === undefined ? {} : { crossAssetStore })
  })
  // One cross-asset source, two readers with two shapes: the analysis context reads through the
  // public query method, which validates with the renderer's own parser, while the prediction
  // verifier takes the raw synchronous query and parses the snapshot itself. Handing the async
  // method to the verifier would make `parseCrossAssetSnapshot(Promise)` return undefined and
  // silently produce no observations at all.
  if (crossAssetQuery) {
    input.intelligenceModule.publicQueryService.setCrossAssetQuery({ query: (input: CrossAssetQueryInput) => crossAssetQuery.query(input) })
    input.intelligenceModule.marketAnalysisRuntime.setCrossAssetQuery((input: CrossAssetQueryInput) => crossAssetQuery.query(input))
  }
  /*
   * 市场状态（急动）：这块数据的**第三个读者**，走的是模块信号那条路，不进分析上下文。
   *
   * 三个入口都取现成的：存量的 5 分钟 K（`queryAt`）、宏观序列（美元/黄金，与快照同一份）、
   * 以及「这一刻纳指走哪条腿」——后者照抄面板快照的结论，不在这里重算一遍选择逻辑。
   * 拍桶、K 对齐、缺口与漏拍的判定都在市场状态自己的读取口与规则里，这里一个字不复制。
   *
   * 库或快照查询没装起来就不挂：那条腿读不到，扫描记 `unreadable`，不会被画成「市场很安静」。
   */
  if (crossAssetStore && crossAssetQuery) {
    const sharpMoveState = createMarketStateOutsideStateStore<SharpMoveLeg>(
      crossAssetStore, MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY
    )
    const rangeBreakState = createMarketStateOutsideStateStore<SharpMoveLeg>(
      crossAssetStore, MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY
    )
    input.intelligenceModule.publicQueryService.addModuleSignalProducer(attachMarketStateSignals({
      readClosedBars: query => crossAssetStore.queryAt({ ...query, symbol: query.symbol as ClosedBar['symbol'] }),
      readMacroSeries: (seriesId, fromMs, toMs) => input.intelligenceModule.macroMarket.store.series(seriesId, fromMs, toMs),
      readIndexSource: ({ asOf }) => crossAssetQuery.query({ range: '24h', asOf }).indexSource,
      // 急动的状态机：与区间突破同一套「上一拍是否已超阈」，但**各自的键**，互不覆盖。
      readPreviousExceeded: query => sharpMoveState.readPrevious(query),
      writeExceeded: ({ tickBucketStart, exceeded }) =>
        sharpMoveState.write({ tickBucketStart, outside: exceeded })
    }))
    // 区间突破：同一份 5 分钟存量与同一个 indexSource，但读法是「三个完整日的盘中高低」，
    // 日界/交易日/当日桶不进区间都在它自己的读取口里定。
    input.intelligenceModule.publicQueryService.addModuleSignalProducer(attachMarketStateRangeBreakSignals({
      readClosedBars: query => crossAssetStore.queryAt({ ...query, symbol: query.symbol as ClosedBar['symbol'] }),
      readIndexSource: ({ asOf }) => crossAssetQuery.query({ range: '24h', asOf }).indexSource,
      /**
       * 状态机的「上一拍是否仍在区间外」**落库**（`cross_asset_meta` 那张 KV 表，本 store 自己就有）。
       *
       * 只放内存的话，重启后第一拍会把「一直在外面」误判成新突破、再报一次——这正是用户
       * 「有分析就卡」那天反复收到的那类通知。键里带拍桶：只有**正好上一拍**的记录才算数，
       * 中间漏了一拍就按「没有历史」处理（见到即新），不拿几小时前的状态冒充上一拍。
       */
      readPreviousPassed: query => rangeBreakState.readPrevious(query),
      writeOutside: ({ tickBucketStart, outside }) =>
        rangeBreakState.write({ tickBucketStart, outside })
    }))
    /*
     * 判读变化：读的是面板快照里现成的那份判读，比的是账本里最近一次**已落地**的判读。
     * 不从进程内存取——重启后同一个判读会被当成「变了」再报一次，那是假通知且难复现。
     */
    /**
     * 确认拍（Chief 2026-12-13）：变化拍只落 pending、不发；下一拍仍是新档才交信号并**当场发轻通知**。
     * 状态表与分析运行同一个库（`market-analysis`）：确认态必须落库，重启后不许把旧状态当新变化再推。
     */
    const regimeEvents = createMarketStateRegimeEventStore(input.intelligenceModule.marketAnalysisRuntime.database)
    input.intelligenceModule.publicQueryService.addModuleSignalProducer(attachMarketStateReadingChangeSignals({
      readReading: ({ asOf }) => crossAssetQuery.query({ range: crossAssetReadingPolicy.window, asOf }).reading,
      readPreviousLanded: () => {
        const index = input.intelligenceModule.marketAnalysisRuntime.repository
          .latestQueuedReadingScenarioIndex(readingChangeTriggerKeys)
        if (index === undefined) return null
        // `-1` = 那次落地是 `no-match`：仍然是一次落地，只是不是某个剧本。
        return { scenario: index < 0 ? null : readingScenarioIds[index] ?? null }
      },
      confirmation: {
        store: regimeEvents,
        tickGapMs: analysisSchedulePolicy.tickIntervalMs,
        maxPendingTicks: 4,
        notify: async ({ ruleId, reading, bucket }) => {
          const submit = input.intelligenceModule.submitNotification
          if (submit === undefined) return
          const request = buildRegimeChangeRequest({ ruleId, observedAt: bucket }, reading)
          if (request === undefined) return
          await submit(request)
        },
        log: line => input.deps.log?.(line.level, String(line.metadata?.marker ?? 'MI_MARKET_STATE_REGIME_NOTICE'), { message: line.message, ...(line.metadata ?? {}) })
      }
    }))
  }

  return Object.freeze({
    crossAssetConfiguration, crossAssetStore, crossAssetRuntime, crossAssetIndexRuntime
  })
}

/**
 * 统一端口的 crossAsset 入口（平台装配/本能力 configure 的落点）。
 *
 * 只靠 `CapabilityRuntimePorts` + 能力读口自建：宏观行情 store/runtime/live 在 `dataDir` 下建；
 * 信号 producer 收进本能力登记表（经 `marketWatchReadPorts.queryModuleSignals` 暴露）；判读确认态
 * 落能力自己的 sqlite；周档用平台 `analysisRepository` + `analysisCommands.requestGroupCorrection`。
 * 不再接收任何产品 `IntelligenceModule` 形注入。
 */
export function wireCrossAssetFromRuntimePorts(input: CrossAssetCapabilityPorts) {
  const submitNotification = input.notifications?.submit
  // 跨能力只走 ports.readPorts.get：briefing 读口暴露 installBriefBackfill（不 import briefing 实现）。
  const installBriefBackfill = input.readPorts.get<BriefingReadPort>('briefing')?.installBriefBackfill
  const dataSources = input.readPorts.get<CrossAssetDataSourceReadPort>('data-sources')
  if (
    dataSources?.crossAssetProfiles === undefined
    || dataSources.sourceCredentials === undefined
    || dataSources.requestGovernanceQueue === undefined
  ) {
    throw new Error('market-watch:data-sources-read-port-missing')
  }
  const crossAssetProfiles = dataSources.crossAssetProfiles
  const sourceCredentials = dataSources.sourceCredentials
  const requestGovernanceQueue = dataSources.requestGovernanceQueue
  const macroMarketStore = createMacroMarketStore(join(input.dataDir, macroMarketStoragePolicy.fileName))
  const resolveProfile = (sourceId: string) => crossAssetProfiles.resolveProfile(sourceId)
  const getCredential = (credentialRef: string) => sourceCredentials.getByRef(credentialRef)
  const onMacroError = (error: unknown, sourceId: string) => {
    input.log?.('warn', 'MI_MACRO_MARKET_ERROR', { sourceId, message: String(error).slice(0, 200) })
  }
  const macroMarketRuntime = createMacroMarketRuntime({
    jobRuntime: input.jobRuntime,
    store: macroMarketStore,
    resolveProfile,
    getCredential,
    dataDirectory: input.dataDir,
    fetchImpl: input.platformFetch,
    ...(submitNotification === undefined ? {} : { submitNotification }),
    onError: onMacroError
  })
  const binanceXauRuntime = createBinanceXauRuntime({
    store: macroMarketStore,
    jobRuntime: input.jobRuntime,
    resolveProfile: async sourceId => (await resolveProfile(sourceId)) ?? {},
    fetchImpl: input.platformFetch,
    onError: onMacroError
  })
  const macroMarketLive = createBinanceXauLive({
    resolveProfile: async sourceId => (await resolveProfile(sourceId)) ?? {},
    ...(input.createPlatformWebSocket === undefined ? {} : { createWebSocket: input.createPlatformWebSocket }),
    onError: error => input.log?.('warn', 'MI_MACRO_MARKET_LIVE_ERROR', { message: String(error).slice(0, 200) })
  })
  const regimeDatabase = openSqliteDatabase(join(input.dataDir, 'market-state-regime.sqlite'))
  const signalProducers: ModuleSignalQuery[] = []
  let crossAssetQueryFn: ((queryInput: CrossAssetQueryInput) => unknown) | undefined
  const weeklyRepository = input.analysisRepository as unknown as Parameters<typeof startMarketStateWeeklyRegime>[0]['repository'] & Readonly<{
    latestQueuedReadingScenarioIndex?: (triggerKeys: readonly string[]) => number | undefined
  }>
  const requestGroupCorrection: CrossAssetWiringModule['marketAnalysisRuntime']['requestGroupCorrection'] = (
    eventGroupId,
    triggerKey,
    moduleId,
    retryOfRunId
  ) => {
    const commands = input.analysisCommands
    if (commands === undefined) return Promise.reject(new Error('market-watch:analysis-commands-unavailable'))
    return commands.requestGroupCorrection(eventGroupId, triggerKey, moduleId, retryOfRunId)
  }
  const wired = wireCrossAsset({
    register: input.ipc.register,
    deps: {
      jobRuntime: input.jobRuntime,
      platformFetch: input.platformFetch,
      ...(input.getNetworkSettings === undefined ? {} : { getNetworkSettings: input.getNetworkSettings }),
      ...(input.log === undefined ? {} : { log: input.log })
    },
    intelligenceModule: {
      crossAssetProfiles,
      sourceCredentials,
      requestGovernanceQueue,
      macroMarket: macroMarketRuntime,
      publicQueryService: {
        setCrossAssetQuery: (value: unknown) => {
          const query = value !== null && typeof value === 'object'
            ? (value as { query?: unknown }).query
            : undefined
          if (typeof query === 'function') crossAssetQueryFn = query as (queryInput: CrossAssetQueryInput) => unknown
        },
        addModuleSignalProducer: (producer: unknown) => {
          signalProducers.push(producer as ModuleSignalQuery)
        }
      },
      marketAnalysisRuntime: {
        database: regimeDatabase,
        repository: weeklyRepository as never,
        requestGroupCorrection,
        setCrossAssetQuery: (query: unknown) => {
          if (typeof query === 'function') crossAssetQueryFn = query as (queryInput: CrossAssetQueryInput) => unknown
        }
      },
      ...(submitNotification === undefined ? {} : { submitNotification })
    },
    productId: input.productId,
    productDataDir: input.dataDir,
    ...(installBriefBackfill === undefined ? {} : { installBriefBackfill }),
    ...(input.getTimeZone === undefined ? {} : { readerTimeZone: input.getTimeZone })
  })
  const macroMarketSnapshot = createMacroMarketSnapshotQuery({
    store: macroMarketStore,
    now: Date.now,
    live: macroMarketLive.snapshot
  })
  const readHealthAll = sourceHealthReaderOf(input)
  const dashboardFeedStatus = createDashboardFeedStatusQuery({
    resolveProfile: sourceId => resolveProfile(sourceId) as never,
    hasCredential: async credentialRef => {
      const credential = await getCredential(credentialRef)
      return Boolean(credential && typeof credential === 'object' && 'apiKey' in credential && credential.apiKey)
    },
    readNote: key => macroMarketStore.readNote(key),
    ...(readHealthAll === undefined ? {} : { readHealthAll })
  })
  const queryCrossAssetSnapshot = async (
    queryInput: Readonly<{ range: '1h' | '24h' | '7d'; asOf: string; knowledgeAt: string }>
  ): Promise<CrossAssetSnapshot | undefined> => {
    if (crossAssetQueryFn === undefined) return undefined
    try {
      const raw = await Promise.resolve(crossAssetQueryFn(queryInput))
      if (raw === undefined) return undefined
      const rejection: { field?: string } = {}
      const parsed = parseCrossAssetSnapshot(raw, rejection)
      recordCrossAssetFailure(parsed ? null : crossAssetRejected(rejection.field))
      return parsed ?? undefined
    } catch (error) {
      recordCrossAssetFailure(crossAssetThrew(error))
      return undefined
    }
  }
  void macroMarketLive.reconcile().catch(() => undefined)
  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    void macroMarketLive.dispose().catch(() => undefined)
    wired.crossAssetRuntime?.dispose()
    wired.crossAssetIndexRuntime?.dispose()
    wired.crossAssetStore?.close()
    macroMarketStore.close()
    regimeDatabase.close()
  }
  return {
    ...wired,
    macroMarketStore,
    macroMarketRuntime,
    binanceXauRuntime,
    macroMarketLive,
    macroMarketSnapshot,
    dashboardFeedStatus,
    signalProducers,
    queryCrossAssetSnapshot,
    getCrossAssetQueryFailure: (): string | null => readCrossAssetFailure(),
    dispose
  }
}

/**
 * 统一端口下各源的最近成功/失败时刻：跨能力只走 intelligence 读口（`getSourceHealth`），
 * 取不到该能力读口或答案形状不合法时返回 undefined，由 `dashboardFeedStatus` 走既有「读不到不编造」。
 */
function sourceHealthReaderOf(
  input: CrossAssetCapabilityPorts
): (() => Promise<Readonly<Record<string, SourceHealthReading>> | undefined>) | undefined {
  const intelligence = input.readPorts.get<IntelligenceSourceHealthReadPort>('intelligence')
  const getSourceHealth = intelligence?.getSourceHealth
  if (typeof getSourceHealth !== 'function') return undefined
  return async () => {
    const result = await getSourceHealth({ asOf: input.now() })
    const data = result !== null && typeof result === 'object' && 'data' in result
      ? (result as Readonly<{ data?: unknown }>).data
      : undefined
    const sources = data !== null && data !== undefined && typeof data === 'object' && 'sources' in data
      ? (data as Readonly<{ sources?: unknown }>).sources
      : undefined
    if (!Array.isArray(sources)) return undefined
    const readings: Record<string, SourceHealthReading> = {}
    for (const entry of sources) {
      if (entry === null || typeof entry !== 'object') continue
      const sourceId = (entry as Readonly<{ sourceId?: unknown }>).sourceId
      if (typeof sourceId !== 'string') continue
      const lastSuccessAt = (entry as Readonly<{ latestSuccessAt?: unknown }>).latestSuccessAt
      const lastFailureAt = (entry as Readonly<{ latestFailureAt?: unknown }>).latestFailureAt
      readings[sourceId] = {
        ...(typeof lastSuccessAt === 'string' ? { lastSuccessAt } : {}),
        ...(typeof lastFailureAt === 'string' ? { lastFailureAt } : {})
      }
    }
    return readings
  }
}
