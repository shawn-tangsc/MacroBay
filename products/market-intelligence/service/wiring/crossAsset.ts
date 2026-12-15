import { join } from 'node:path'

import { createPlatformWebSocketFactory } from '@platform/network/platformWebSocket'

import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { createBinanceCrossAssetClient } from '../intelligence/cross-asset/binanceCrossAssetClient'
import type { ClosedBar } from '../intelligence/cross-asset/binanceCrossAssetClient'
import { createBinanceCrossAssetStream } from '../intelligence/cross-asset/binanceCrossAssetStream'
import { createCrossAssetIndexRuntime } from '../intelligence/cross-asset/crossAssetIndexRuntime'
import { createCrossAssetRuntime } from '../intelligence/cross-asset/crossAssetRuntime'
import { createCrossAssetSnapshotQuery } from '../intelligence/cross-asset/crossAssetSnapshotQuery'
import { createCrossAssetSourceConfiguration } from '../intelligence/cross-asset/crossAssetSourceConfiguration'
import { createCrossAssetStore, crossAssetStoragePolicy } from '../intelligence/cross-asset/crossAssetStore'
import { registerCrossAssetIpc } from '../intelligence/cross-asset/registerCrossAssetIpc'
import { installBriefMarketBackfill } from '../intelligence/daily-briefing/dailyBriefMarketBackfill'
import { registerMarketRetention } from '../intelligence/retention/registerMarketRetention'
import { crossAssetPolicy } from '../intelligence/cross-asset/crossAssetPolicy'
import { attachMarketStateRangeBreakSignals } from '../intelligence/signals/attachMarketStateRangeBreak'
import { attachMarketStateReadingChangeSignals } from '../intelligence/signals/attachMarketStateReadingChange'
import { createMarketStateRegimeEventStore } from '../intelligence/store/marketStateRegimeEventStore'
import { buildRegimeChangeRequest } from '../intelligence/signals/marketStateRegimeNotification'
import { analysisSchedulePolicy } from '../intelligence/analysis/analysisSchedulePolicy'
import { registerMarketStateWeeklyJob } from '../intelligence/jobs/marketStateWeeklyRegimeJob'
import { createMacroLegSessionOf } from '../intelligence/macro-market/macroLegSessionCalendar'
import { createWeeklyRegimeStarter } from '../intelligence/jobs/marketStateWeeklyRegimeTrigger'
import { decideWeeklyCatchUp } from '../intelligence/jobs/weeklyRegimeCatchUp'
import { crossAssetReadingPolicy } from '../intelligence/cross-asset/crossAssetReading'
import { readingChangeRuleIds, readingScenarioIds } from '../intelligence/signals/marketStateReadingChange'
import { attachMarketStateSignals } from '../intelligence/signals/attachMarketStateSignals'
import { notifySourceRefusal } from '../intelligence/macro-market/sourceRefusalNotifier'
import { createSourceRefusalRegistry } from '../intelligence/macro-market/sourceRefusalRegistry'

import type { ProductBootstrapDependencies } from '../bootstrap'
import type { IntelligenceModule } from '../intelligence/intelligenceModule'

/**
 * 跨资产那块装配：源配置、库、Binance 客户端、指数运行时、快照查询、IPC、保留策略，
 * 以及两个读者（分析上下文 / 预测校验）各自的查询口。
 *
 * **只搬家不改行为**（架构师方案 W1）：`try/catch` 仍然是吞掉的（库打不开时其余能力照常可用）、
 * 注册与装配顺序逐字不动、`register` 必须是采样模式包装过的那一个。
 * 判据：`bootstrap.test.ts` 里「跨资产数据库打开失败时其余路由仍在」那条失败分支 + `seal` 87 条。
 */
/** 判读变化两条规则的触发键：账本里按它们找「上一个已落地判读」。 */
const readingChangeTriggerKeys = Object.freeze([
  `signal.market-state.${readingChangeRuleIds.flip}`,
  `signal.market-state.${readingChangeRuleIds.noMatch}`
])

/** 两个状态机各一个键：同一份「是否仍在外面」的语义，但互不覆盖。 */
const SHARP_MOVE_EXCEEDED_KEY = 'market-state.sharp-move.exceeded'

/**
 * 读状态机上一拍的状态：**只认「正好上一拍」**。
 *
 * 中间漏了一拍、或重启后桶对不上，都当「没有历史」（见到即新）——不拿几小时前的状态冒充上一拍，
 * 否则重启后的第一次会永远不报。读坏了也当没有历史：宁可多报一次，不要让一条坏记录把状态机卡死。
 */
function readOutsideState(
  raw: string | undefined,
  previousTickBucketStart: string
): Readonly<Partial<Record<string, boolean>>> {
  if (raw === undefined) return {}
  try {
    const parsed = JSON.parse(raw) as { bucket?: string; outside?: Record<string, boolean> }
    if (parsed.bucket !== previousTickBucketStart || parsed.outside === undefined) return {}
    return parsed.outside
  } catch {
    return {}
  }
}

/** 区间突破状态机的持久键：值是 `{ bucket, outside: { btc: true, … } }`。 */
const RANGE_BREAK_OUTSIDE_KEY = 'market-state.range-break.outside'

export function wireCrossAsset(input: Readonly<{
  register: ProductIpcRegistrar
  deps: Pick<ProductBootstrapDependencies, 'jobRuntime' | 'platformFetch' | 'getNetworkSettings' | 'log'>
  intelligenceModule: IntelligenceModule
  productDataDir: string
  /** 读者的显示时区（周档 cron 用它）；缺省按宿主时区。 */
  readerTimeZone?: () => string
}>): Readonly<{
  crossAssetConfiguration: ReturnType<typeof createCrossAssetSourceConfiguration>
  crossAssetStore: ReturnType<typeof createCrossAssetStore> | undefined
  crossAssetRuntime: ReturnType<typeof createCrossAssetRuntime> | undefined
  crossAssetIndexRuntime: ReturnType<typeof createCrossAssetIndexRuntime> | undefined
  crossAssetQuery: ReturnType<typeof createCrossAssetSnapshotQuery> | undefined
}> {
  const crossAssetConfiguration = createCrossAssetSourceConfiguration({ profileStore: input.intelligenceModule.crossAssetProfiles })
  let crossAssetStore: ReturnType<typeof createCrossAssetStore> | undefined
  try { crossAssetStore = createCrossAssetStore(join(input.productDataDir, crossAssetStoragePolicy.fileName)) }
  catch { /* Preserve the unavailable feature database; other product capabilities remain usable. */ }
  const crossAssetClient = createBinanceCrossAssetClient({ platformFetch: input.deps.platformFetch ?? (async () => { throw new Error('dependency-unavailable') }), requestGovernanceQueue: input.intelligenceModule.requestGovernanceQueue })
  if (crossAssetStore) installBriefMarketBackfill(crossAssetStore, crossAssetClient)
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
  /**
   * 周档作业（用户 2026-12-13 拍板；方案 184 §1.1）：handler 在这里注册一次，
   * 排期由 `apply(true)` 挂上（cron 0 8 * * 1 + 读者时区）——关掉就 `removeSchedule`，不留常驻定义。
   *
   * `enqueue` 用分析侧给的 `createWeeklyRegimeStarter`（造组 → 造运行，带 `moduleId: 'market-state'`）；
   * 触发键不是周档形态时它返回 `invalid-trigger-key`，不抛。
   */
  /** 周档那一跳只造一份：定时与补跑共用，键、模块、原因码因此不可能分叉。 */
  const startWeeklyRegime = createWeeklyRegimeStarter({
    log: (event, fields) => input.deps.log?.('info', event, { ...(fields ?? {}) }),
    repository: input.intelligenceModule.marketAnalysisRuntime.repository,
    requestGroupCorrection: () => input.intelligenceModule.marketAnalysisRuntime.requestGroupCorrection,
    now: () => new Date().toISOString()
  })
  const readTimeZone = () => input.readerTimeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const weeklyRegimeJob = registerMarketStateWeeklyJob(input.deps.jobRuntime, {
    enqueue: async request => {
      const outcome = await startWeeklyRegime(request)
      // 结果留痕：queued / not-due / invalid-trigger-key 三种都要能事后查到（静默跳过最难查）。
      input.deps.log?.('info', 'MI_MARKET_STATE_WEEKLY', { triggerKey: request.triggerKey, outcome })
    },
    timeZone: readTimeZone,
    log: line => input.deps.log?.(line.level, 'MI_MARKET_STATE_WEEKLY', { message: line.message, ...(line.metadata ?? {}) })
  })
  weeklyRegimeJob.apply(true)
  /**
   * 启动补跑（Chief 2026-12-14）：周一 08:00 那一刻程序不在，这一周不该凭空少一份判断。
   * 同一个键、同一个 moduleId、同一个原因码，走已有的那一跳，不新开分析路径；同一周靠键去重。
   */
  void (async () => {
    try {
      const decision = decideWeeklyCatchUp({
        now: new Date(),
        timeZone: readTimeZone(),
        hasRunThisWeek: triggerKey => input.intelligenceModule.marketAnalysisRuntime.repository.listRuns().some(run => run.triggerKey === triggerKey)
      })
      if (decision.action !== 'enqueue') {
        input.deps.log?.('info', 'MI_MARKET_STATE_WEEKLY_CATCH_UP', { action: 'skip', reason: decision.reason, triggerKey: decision.triggerKey })
        return
      }
      const outcome = await startWeeklyRegime({
        triggerKey: decision.triggerKey, moduleId: 'market-state',
        reasonCode: 'market-state-weekly', requestedAt: new Date().toISOString()
      })
      input.deps.log?.('info', 'MI_MARKET_STATE_WEEKLY_CATCH_UP', {
        action: 'enqueue', outcome, triggerKey: decision.triggerKey, weekDueAt: decision.weekDueAt, reason: decision.reason
      })
    } catch (error) {
      input.deps.log?.('warn', 'MI_MARKET_STATE_WEEKLY_CATCH_UP', { action: 'failed', error: error instanceof Error ? error.message : String(error) })
    }
  })()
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
  registerCrossAssetIpc(input.register, { now: Date.now, runtime: crossAssetRuntime, query: crossAssetQuery, configuration: crossAssetConfiguration })
  // Every store answers one retention policy, by one daily job and one look at startup: a store that
  // has been kept since the product shipped has months of folding to do, and waiting for the first
  // midnight would leave the reader's disk exactly as it was for a day.
  //
  // Registration is deliberately outside the `if (crossAssetStore)` guard: a cross-asset database that
  // refused to open used to take the whole pass down with it, leaving macro, news, analysis and the raw
  // records unpruned forever. The missing station is named in one skip line instead (reason below), so
  // "not pruned this time" is never silent.
  const newsStore = input.intelligenceModule.newsSentiment.store
  registerMarketRetention({
    jobRuntime: input.deps.jobRuntime,
    macroStore: input.intelligenceModule.macroMarket.store,
    ...(crossAssetStore ? { crossAssetStore } : {}),
    analysisRepository: input.intelligenceModule.marketAnalysisRuntime.repository,
    ...(newsStore ? { newsStore } : {}),
    // 原始记录也挂这一跑（0.4.5 缺陷③ 的接线）：它没有自己的开关，也就不该有自己的调度。
    rawRecordStore: input.intelligenceModule.rawRecordStore,
    ...(crossAssetStore ? {} : { skipReasons: { crossAsset: 'cross-asset-store-unavailable' } })
  })
  // One cross-asset source, two readers with two shapes: the analysis context reads through the
  // public query method, which validates with the renderer's own parser, while the prediction
  // verifier takes the raw synchronous query and parses the snapshot itself. Handing the async
  // method to the verifier would make `parseCrossAssetSnapshot(Promise)` return undefined and
  // silently produce no observations at all.
  if (crossAssetQuery) {
    input.intelligenceModule.publicQueryService.setCrossAssetQuery({ query: input => crossAssetQuery.query(input) })
    input.intelligenceModule.marketAnalysisRuntime.setCrossAssetQuery(input => crossAssetQuery.query(input))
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
    input.intelligenceModule.publicQueryService.addModuleSignalProducer(attachMarketStateSignals({
      readClosedBars: query => crossAssetStore.queryAt({ ...query, symbol: query.symbol as ClosedBar['symbol'] }),
      readMacroSeries: (seriesId, fromMs, toMs) => input.intelligenceModule.macroMarket.store.series(seriesId, fromMs, toMs),
      readIndexSource: ({ asOf }) => crossAssetQuery.query({ range: '24h', asOf }).indexSource,
      // 急动的状态机：与区间突破同一套「上一拍是否已超阈」，但**各自的键**，互不覆盖。
      readPreviousExceeded: ({ previousTickBucketStart }) =>
        readOutsideState(crossAssetStore.readNote(SHARP_MOVE_EXCEEDED_KEY), previousTickBucketStart),
      writeExceeded: ({ tickBucketStart, exceeded }) => {
        crossAssetStore.note(SHARP_MOVE_EXCEEDED_KEY, JSON.stringify({ bucket: tickBucketStart, outside: exceeded }))
      }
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
      readPreviousPassed: ({ previousTickBucketStart }) =>
        readOutsideState(crossAssetStore.readNote(RANGE_BREAK_OUTSIDE_KEY), previousTickBucketStart),
      writeOutside: ({ tickBucketStart, outside }) => {
        crossAssetStore.note(RANGE_BREAK_OUTSIDE_KEY, JSON.stringify({ bucket: tickBucketStart, outside }))
      }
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
    crossAssetConfiguration, crossAssetStore, crossAssetRuntime, crossAssetIndexRuntime, crossAssetQuery
  })
}
