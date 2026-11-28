import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'

import { allSources } from './application/providerRegistry'
import { projectJobRegistration } from './application/sourceJobRegistration'
import { createCryptoEtfFlowClient } from './application/cryptoEtfFlowClient'
import type { EtfFlowHistoryRow } from './etf/etfFlowHistoryParser'
import { etfMergePrecedence, readMergedEtfRows, tagEtfSourceRows } from './etf/etfSourceMerge'
import { cryptoEtfSourcePolicy } from './application/cryptoEtfSourcePolicy'
import { zeroXRouterSourcePolicy } from './application/zeroXRouterSourcePolicy'
import { createZeroXRouterEtfFlowHistoryClient } from './application/zeroXRouterEtfFlowHistoryClient'
import { createSourceRequestGovernanceQueue } from './application/sourceRequestGovernance'
import { createEtfCurrentStateRefreshService } from './etf/etfCurrentStateRefreshService'
import { createEtfCurrentStateSqliteStorage, createEtfCurrentStateStore } from './store/etfCurrentStateStore'
import { createFundingRateHistorySqliteStore } from './store/fundingRateHistoryStore'
import { createFundingRateHistoryRefreshService } from './funding-rate/fundingRateHistoryRefreshService'
import { createBinanceFundingRateHistoryClient } from './funding-rate/binanceFundingRateHistoryClient'
import { createPerpetualPositioningSqliteStore } from './store/perpetualPositioningStore'
import { createBinanceOpenInterestClient } from './open-interest/binanceOpenInterestClient'
import { createOpenInterestRefreshService } from './open-interest/openInterestRefreshService'
import { createSignalledOpenInterestRefresh } from './signals/openInterestSignalNotifier'
import { createSignalledFundingSignFlipRefresh } from './signals/fundingSignFlipNotifier'
import { queryOpenInterestHistoryAsync } from './public-query/openInterestHistoryQuery'
import { queryFundingRateHistoryAsync } from './public-query/fundingRateHistoryQuery'
import { etfFlowAnomalyHandoff } from './signals/etfFlowAnomalyHandoff'
import { notifyEtfCapitalFlowUpdates } from './signals/capitalFlowUpdateNotifier'
import { notifyStablecoinCapitalUpdate } from './capital-conditions/stablecoinCapitalUpdateNotifier'
import { createMacroMarketRuntime } from './macro-market/macroMarketRuntime'
import type { MacroMarketStore } from './macro-market/macroMarketStore'
import { createMacroMarketLive } from './macro-market/macroMarketLive'
import { macroMarketPolicy } from './macro-market/macroMarketPolicy'
import { createDashboardFeedStatusQuery } from './macro-market/dashboardFeedStatusQuery'
import { createCapitalConditionsHttpClient, type CapitalConditionsPlatformFetch } from './capital-conditions/capitalConditionsHttpClient'
import { createCapitalConditionsRefreshService } from './capital-conditions/capitalConditionsRefreshService'
import { createCapitalConditionsSourceIntegration } from './capital-conditions/capitalConditionsSourceIntegration'
import { createCapitalConditionsStateJsonStorage, createCapitalConditionsCurrentStateStore } from './capital-conditions/stablecoinCapitalCurrentStateStore'
import { createCapitalConditionsSnapshotQueryService } from './capital-conditions/capitalConditionsSnapshotQuery'
import { createZeroXRouterCalendarEvidenceAdmissionService } from './macro-calendar/0xrouter-calendar/zeroXRouterCalendarEvidenceAdmissionService'
import { createMacroCalendarEvidenceStore } from './macro-calendar/macroCalendarEvidenceStore'
import { resolveFactSource, type FactSourceResolution, type MarketFactId } from '../../contracts/factSources'
import type { MacroCalendarEvidenceArchive } from './macro-calendar/macroCalendarEvidenceArchive'
import type { IntelligencePipeline } from './application/intelligencePipeline'
import type { RawRecordStore } from './application/rawRecordStore'
import type { SourceProfileStore } from './application/sourceProfileStore'
import type { IntelligenceCredentialStore } from './store/intelligenceCredentialStore'

/**
 * `intelligenceModule` 的市场数据运行时与就绪解析（拆分 M3，2026-11-15，**只搬不改**）。
 *
 * 这一段是 ETF / 资金费率 / 永续持仓 / 宏观市场序列 / 金价流 / 稳定币资金条件的装配，
 * 外加「谁在供 `etf-net-flow`」那一段每轮现算的就绪解析和面板用的来源状态读口。
 * 全部自包含：只吃显式入参（存储、作业运行时、平台取文通道），回给调用方下游要用的那些值。
 *
 * 与搬出来之前相比，**唯一差异是入参解构**：原先读闭包里的 `hooks.platformFetch` /
 * `hooks?.submitNotification` / `hooks.createPlatformWebSocket` 与模块函数
 * `getIntelligenceProductDataDir()`，现在分别由 `platformFetch` / `submitNotification` /
 * `createPlatformWebSocket` / `dataDir` 传入（`dataDir` 与那个函数取的是同一个值）。
 */
export function createIntelligenceMarketData(input: {
  jobRuntime: JobRuntime
  dataDir: string
  profileStore: SourceProfileStore
  credentialStore: IntelligenceCredentialStore
  pipeline: IntelligencePipeline
  /**
   * 宏观市场历史表：与 pipeline 的整窗出口共用同一份连接（日频国债收盘写、DXY 与金价也写），
   * 所以由上层建好传进来，这里不再自己开第二个连接。
   */
  macroMarketStore: MacroMarketStore
  macroCalendarEvidenceArchive: MacroCalendarEvidenceArchive
  platformFetch: CapitalConditionsPlatformFetch
  /** 读者时区：通知的去重键要「读者日」（`shellTimeZone.get()` 由宿主注入，与舆情那条同一条链路）。 */
  timeZone: () => string
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  createPlatformWebSocket?: () => PlatformWebSocketConstructor
  /**
   * 平台落盘日志（app.log）。这里只往下一层透传：稳定币状态被版本升级丢掉时要留一条诊断，
   * 用 `console.warn` 在打包后是拿不到的（走 stdout，app.log 收不到）。
   */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}) {
  const {
    jobRuntime, dataDir, profileStore, credentialStore, pipeline, macroMarketStore, macroCalendarEvidenceArchive,
    platformFetch, timeZone, submitNotification, createPlatformWebSocket, log
  } = input
  const capitalConditionsStore = createCapitalConditionsCurrentStateStore({
    storage: createCapitalConditionsStateJsonStorage(join(dataDir, 'capital-conditions-state.json')),
    ...(log === undefined ? {} : { log })
  })
  const etfCurrentStateStore = createEtfCurrentStateStore({
    storage: createEtfCurrentStateSqliteStorage(join(dataDir, 'etf-current-state.sqlite'))
  })
  const requestGovernanceQueue = createSourceRequestGovernanceQueue({ now: () => Date.now() })
  const fundingRateHistoryStore = createFundingRateHistorySqliteStore(join(dataDir, 'funding-rate-history.sqlite'))
  const fundingRateHistoryClient = createBinanceFundingRateHistoryClient({ platformFetch: platformFetch as typeof fetch })
  const fundingRateHistoryRefresh = createFundingRateHistoryRefreshService({
    isEnabled: async () => (await profileStore.resolveProfile('binance-futures-positioning')).enabled,
    requestHistory: fundingRateHistoryClient.requestHistory,
    store: fundingRateHistoryStore,
    now: () => new Date().toISOString()
  })
  // The positioning series is the second half of the same source: a funding rate without the
  // open interest behind it cannot tell deleveraging from crowding.
  const perpetualPositioningStore = createPerpetualPositioningSqliteStore(join(dataDir, 'perpetual-positioning.sqlite'))
  const openInterestClient = createBinanceOpenInterestClient({ platformFetch: platformFetch as typeof fetch })
  const openInterestRefresh = createOpenInterestRefreshService({
    isEnabled: async () => (await profileStore.resolveProfile('binance-futures-positioning')).enabled,
    client: openInterestClient,
    store: perpetualPositioningStore,
    now: () => new Date().toISOString()
  })
  const openInterestWithSignals = createSignalledOpenInterestRefresh({ refresh: openInterestRefresh.refresh,
    readHistory: input => queryOpenInterestHistoryAsync({ ...input, store: perpetualPositioningStore }),
    ...(submitNotification === undefined ? {} : { submit: submitNotification }) })
  // 费率那半同样「采集完再出站」：同一个来源、同一条刷新路径，不新造节奏、不加定时器。
  // 只多一个读者时区入参——结算时刻要按读者本地时间显示在通知正文里。
  const fundingRateHistoryWithSignals = createSignalledFundingSignFlipRefresh({
    refresh: fundingRateHistoryRefresh.refresh,
    readHistory: input => queryFundingRateHistoryAsync({ ...input, store: fundingRateHistoryStore }),
    timeZone,
    ...(submitNotification === undefined ? {} : { submit: submitNotification })
  })
  const cryptoEtfFlowClient = createCryptoEtfFlowClient({ platformFetch })
  // The macro-market series (dollar, gold, offshore yuan, stablecoin peg) come from a credentialed
  // REST provider, read through the same profile/credential pair every other source uses. The real
  // licensed dollar index is collected by the same runtime into the same store, so the log line
  // takes the failing source id from the collector rather than naming one of the two sources.
  const macroMarket = createMacroMarketRuntime({
    jobRuntime,
    store: macroMarketStore,
    resolveProfile: sourceId => profileStore.resolveProfile(sourceId),
    getCredential: credentialRef => credentialStore.getByRef(credentialRef as never),
    dataDirectory: dataDir,
    onError: (error, sourceId) => { console.log(JSON.stringify({ marker: 'MI_MACRO_MARKET_ERROR', sourceId, message: String(error).slice(0, 200) })) },
    // 品种被供应商永久拒绝（套餐不含/品种下架）要主动说一次：只写在卡面上读者不会去看
    // （用户 2026-11-16「出现这种情况，还要通知出来」）。
    ...(submitNotification === undefined ? {} : { submitNotification })
  })
  // The gold stream shares that source's switch and credential but never its store: it is built only
  // when the desktop shell could hand over the platform socket, so a headless run has no stream.
  const macroMarketLive = createMacroMarketLive({
    source: {
      resolveProfile: sourceId => profileStore.resolveProfile(sourceId),
      getCredential: credentialRef => credentialStore.getByRef(credentialRef as never)
    },
    ...(createPlatformWebSocket === undefined ? {} : { createWebSocket: createPlatformWebSocket }),
    onError: error => { console.log(JSON.stringify({ marker: 'MI_MACRO_MARKET_LIVE_ERROR', sourceId: macroMarketPolicy.sourceId, message: String(error).slice(0, 200) })) }
  })
  const zeroXRouterCredential = async () => {
    const profile = await profileStore.resolveProfile(zeroXRouterSourcePolicy.sourceId)
    return profile.credentialRef ? credentialStore.getByRef(profile.credentialRef) : null
  }
  const cryptoEtfCredential = async () => {
    const profile = await profileStore.resolveProfile(cryptoEtfSourcePolicy.sourceId)
    return profile.credentialRef ? credentialStore.getByRef(profile.credentialRef) : null
  }
  /**
   * ETF 两个源的优先级（用户 2026-11-17：**新的覆盖旧的、旧的补新的**）。
   * 数组顺序就是优先级：主源 CryptoETF 在前，备源 0xrouter 在后。
   */
  const etfSourcePrecedence = etfMergePrecedence
  /** 每个源读它自己 profile 上的凭据；备源用的是 0xRouter 那把 key（与三路日历共用）。 */
  const etfApiKey = async (sourceId: string): Promise<string | undefined> => {
    const credential = sourceId === zeroXRouterSourcePolicy.sourceId ? await zeroXRouterCredential() : await cryptoEtfCredential()
    return credential?.apiKey
  }
  // One reader for the strip's macro and cross-asset feed lines: the same profile store and
  // credential store the collectors read, the macro store's own outcome notes, and the pipeline's
  // health for the generic FRED collector. The key itself never leaves the credential store.
  const dashboardFeedStatus = createDashboardFeedStatusQuery({
    resolveProfile: sourceId => profileStore.resolveProfile(sourceId),
    hasCredential: async credentialRef => (await credentialStore.getSafeView(credentialRef as never)).hasCredential === true,
    readNote: key => macroMarket.store.readNote(key),
    readHealth: sourceId => pipeline.getHealth(sourceId)
  })
  const zeroXRouterCalendarEvidenceAdmission = createZeroXRouterCalendarEvidenceAdmissionService({
    requestGovernanceQueue,
    getApiKey: async () => (await zeroXRouterCredential())?.apiKey,
    evidence: createMacroCalendarEvidenceStore(macroCalendarEvidenceArchive)
  })
  /**
   * 每轮现算「谁在供 etf-net-flow」：声明 + 读者开着 + 作业真的注册着 + 就绪。
   * 不缓存——排期异步注册，启动早于排期的那几轮必须解析成 none，而不是被冻结的错误答案。
   */
  const resolveEtfFactSource = async (): Promise<FactSourceResolution> => {
    const scheduled = new Set(jobRuntime.listSchedules().map((definition) => definition.id))
    const registration = projectJobRegistration(allSources(), scheduled)
    const declared = allSources().filter((source) => source.provides?.includes('etf-net-flow') === true)
    const candidates: Array<Readonly<{ sourceId: string; provides: readonly MarketFactId[]; enabled: boolean; jobRegistered: boolean; readiness: string }>> = []
    for (const source of declared) {
      const profile = await profileStore.resolveProfile(source.sourceId)
      candidates.push({
        sourceId: source.sourceId,
        provides: source.provides as readonly MarketFactId[],
        enabled: profile.enabled,
        jobRegistered: registration[source.sourceId] === true,
        readiness: source.readiness
      })
    }
    // **优先级，不是冲突**（用户 2026-11-17：旧源加回来、互相补充、新的覆盖旧的）。
    // 主源 CryptoETF 合格就用它；它不可用（没开/没作业/没就绪）才退到备源 0xRouter。
    // 两个都开着时不再 fail-closed——那会让「两源互补」变成「两源都不采」。
    const byId = new Map(candidates.map((candidate) => [candidate.sourceId, candidate]))
    for (const sourceId of etfSourcePrecedence) {
      const candidate = byId.get(sourceId)
      if (candidate && candidate.enabled && candidate.jobRegistered && candidate.readiness === 'live') {
        return Object.freeze({ kind: 'resolved' as const, sourceId })
      }
    }
    return Object.freeze({ kind: 'none' as const })
  }
  const zeroXRouterEtfFlowClient = createZeroXRouterEtfFlowHistoryClient({ requestGovernanceQueue })
  const etfCurrentStateRefresh = createEtfCurrentStateRefreshService({
    resolveFactSource: resolveEtfFactSource,
    // 每个源读**它自己的**开关与凭据：备源关了就是它不采，不会被主源的 key 顶替。
    isEnabled: async (sourceId: string) => (await profileStore.resolveProfile(sourceId)).enabled,
    hasCredential: async (sourceId: string) => Boolean(await etfApiKey(sourceId)),
    /**
     * 取窗口 = **主源 + 备源各取一次，逐日合并**（用户 2026-11-17：「互相补充，新的覆盖旧的，
     * 只有数据变化的时候」）：
     * - 同一天两个源都有值：**值相同保留旧行**（不翻来源、不产生一次变更）；值不同用主源的；
     * - 只有一边有值：用那一边（备源把主源缺的天补上）；
     * - 每一行写它自己的 `source`，窗口归属由 `etfWindowSource` 回答（主源在场就是主源）。
     */
    requestWindow: async () => {
      /**
       * 行上的来源**只由** `tagEtfSourceRows` 盖：采集侧拿到的是注册表 id，窗口契约认的是窗口 id，
       * 直接把注册表 id 写进行里会让整窗 fail-closed，而失败在刷新层只剩一句 `undefined`
       * ——2026-11-17「备源接进来就再没进过数」就是这么来的。
       */
      const toRows = (days: readonly Readonly<{ tradingDate: string; netFlowUsd: number }>[], id: string): readonly EtfFlowHistoryRow[] | undefined =>
        tagEtfSourceRows(days.map((day) => ({ date: Date.parse(`${day.tradingDate}T00:00:00.000Z`), changeUsd: day.netFlowUsd })), id)
      const read = async (id: string | undefined): Promise<Readonly<{ btc?: readonly EtfFlowHistoryRow[]; eth?: readonly EtfFlowHistoryRow[] }>> => {
        if (id === undefined) return Object.freeze({})
        const profile = await profileStore.resolveProfile(id)
        const apiKey = profile.enabled ? await etfApiKey(id) : undefined
        if (!apiKey) return Object.freeze({})
        if (id === zeroXRouterSourcePolicy.sourceId) {
          // 备源失败现在**不静默**：以前它吞掉原因，界面只表现为「没补上」，谁都查不出为什么。
          // 每支的传输阶段与解析结果各记一条 marker。
          const zero = await zeroXRouterEtfFlowClient.requestWindow(apiKey, (diagnostic) => {
            console.log(JSON.stringify({ marker: 'MI_ETF_STANDBY_DIAGNOSTIC', sourceId: id, asset: diagnostic.asset, transportStage: diagnostic.transportStage, parser: diagnostic.parser }))
          })
          if (zero.state === 'unavailable') return Object.freeze({})
          const btc = zero.btc ? tagEtfSourceRows(zero.btc, id) : undefined
          const eth = zero.eth ? tagEtfSourceRows(zero.eth, id) : undefined
          return Object.freeze({ ...(btc ? { btc } : {}), ...(eth ? { eth } : {}) })
        }
        const result = await cryptoEtfFlowClient.readSettledWindow(apiKey)
        if (result.state === 'available') {
          const btc = toRows(result.btc.days, id)
          const eth = toRows(result.eth.days, id)
          if (!btc || !eth) return Object.freeze({})
          return Object.freeze({ btc, eth })
        }
        if (result.state === 'partial') {
          return Object.freeze({
            ...(result.btc?.state === 'available' ? { btc: toRows(result.btc.days, id) } : {}),
            ...(result.eth?.state === 'available' ? { eth: toRows(result.eth.days, id) } : {})
          })
        }
        return Object.freeze({})
      }
      // 合并方向由 `etfMergePrecedence` 决定，**不看解析结果**：排期是异步注册的，启动那几轮里
      // 「谁被解析成主源」会抖，跟着它定方向就会让备源盖掉主源，还会一轮写出两个不同窗口。
      return readMergedEtfRows({
        read,
        onMerged: (info) => {
          // 合并结果留一条：主源/备源各给几天、并完几天——「有没有补上」不必再靠猜。
          console.log(JSON.stringify({ marker: 'MI_ETF_MERGE', ...info }))
        }
      })
    },
    store: etfCurrentStateStore,
    now: () => new Date().toISOString(),
    // 交接点只交读数；开关、去重参数与事件 id 都在通知层（见 `etfFlowAnomalyHandoff`）。
    ...etfFlowAnomalyHandoff(submitNotification),
    /**
     * R42：数字真的变了才提醒（新交易日 / 已定稿值被修订）。判据在刷新服务里，
     * 这里只负责把变化送进通知层——主备源切换那种「updated 但数没变」不会走到这里。
     */
    handOffUpdates: async (updates) => { await notifyEtfCapitalFlowUpdates(submitNotification, updates, timeZone()) }
  })
  const capitalConditionsRefresh = createCapitalConditionsRefreshService({
    isEnabled: async () => (await profileStore.resolveProfile('defillama-stablecoins')).enabled,
    http: createCapitalConditionsHttpClient({ platformFetch }),
    store: capitalConditionsStore,
    now: () => new Date().toISOString()
  })
  // The historical reader reads **the same all-USD-stablecoin daily series the card derives its
  // snapshot from** (`stablecoincharts/all`, capped at 2 MB), off the same platform fetch and the
  // same source switch as the live refresh. No per-asset endpoint is asked any more: one metric name
  // must not carry two universes, which is what USDT+USDC vs every USD-pegged asset amounts to.
  const capitalConditionsHistoryHttp = createCapitalConditionsHttpClient({
    platformFetch
  })
  /**
   * R42：稳定币总供给变了也提醒一条。判据用现有 `updated`（它的快照比较只比数值，来源与时刻不进比较）；
   * **首轮建档不弹**：上一份快照还不存在时那一轮是建账，不是数据来了。
   */
  const capitalConditionsRefreshWithNotice = Object.freeze({
    probe: () => capitalConditionsRefresh.probe(),
    refresh: async () => {
      const before = await capitalConditionsStore.read().catch(() => null)
      const result = await capitalConditionsRefresh.refresh()
      if (result.state === 'updated' && before?.snapshot) {
        const after = await capitalConditionsStore.read().catch(() => null)
        const snapshot = after?.snapshot
        // 一日变化缺席（序列不够两天）就不发：一条「总供给 X，一日 …」少半句的通知没有意义。
        if (snapshot && snapshot.change1dUsd !== undefined) {
          await notifyStablecoinCapitalUpdate(submitNotification, {
            totalSupplyUsd: snapshot.coreCurrentUsd,
            change1dUsd: snapshot.change1dUsd
          }, snapshot.verifiedAt, timeZone())
        }
      }
      return result
    }
  })
  const capitalConditions = createCapitalConditionsSourceIntegration({
    refreshService: capitalConditionsRefreshWithNotice,
    readHealth: async () => {
      const health = await capitalConditionsStore.readHealth()
      return Object.freeze({
        status: health.status,
        ...(health.lastSuccessAt ? { lastSuccessAt: health.lastSuccessAt } : {}),
        consecutiveFailures: health.consecutiveFailures
      })
    }
  })
  const capitalConditionsQuery = createCapitalConditionsSnapshotQueryService({
    store: capitalConditionsStore,
    etfStore: etfCurrentStateStore,
    isEnabled: async () => (await profileStore.resolveProfile('defillama-stablecoins')).enabled
  })
  return {
    requestGovernanceQueue,
    fundingRateHistoryStore,
    perpetualPositioningStore,
    fundingRateHistoryRefresh: fundingRateHistoryWithSignals,
    openInterestWithSignals,
    macroMarket,
    macroMarketLive,
    zeroXRouterCredential,
    cryptoEtfCredential,
    dashboardFeedStatus,
    zeroXRouterCalendarEvidenceAdmission,
    resolveEtfFactSource,
    etfCurrentStateRefresh,
    capitalConditions,
    capitalConditionsQuery,
    cryptoEtfFlowClient,
    capitalConditionsHistoryHttp
  }
}
