import { join } from 'node:path'

import { resolveConfiguredModel } from '@platform/ai/model-defaults/configuredDefaultModel'

import { newsSentimentStorageReasonOfMessage, type NewsSentimentStorageReason } from '../../contracts/newsSentimentStorage'
import { newsBudgetLimits } from '../../contracts/newsBudgetLimits'
import { budgetObservationNotice } from './analysis/analysisBudgetObservationNotice'
import { createNewsSentimentSettingsJsonStorage, createNewsSentimentSettingsStore } from './news-sentiment/newsSentimentSettingsStore'
import { createNewsSentimentLocalAsk, type NewsSentimentLocalTextInvoke } from './news-sentiment/newsSentimentLocalAsk'
import { runSquareHotTopicsDailySummary, runSquareHotTopicsPatrol } from './square-hot-topics/squareHotTopicsPatrolRun'
import { createNewsSentimentSqliteStore, newsSentimentStoragePolicy } from './news-sentiment/newsSentimentStore'
import { createNewsSentimentServices } from './news-sentiment/newsSentimentServices'
import { readNewsSentimentAutoAnalysis } from './news-sentiment/newsSentimentAutoAnalysisReader'
import { resolveNewsSentimentModel } from './news-sentiment/newsSentimentSettings'
import type { JobRuntime } from '@platform/jobs'

import type { NewsSentimentSettings, NewsSentimentSettingsView } from './schema/newsSentiment'
import { createSquareHotTopicsCollector, type PlatformPageRead } from './square-hot-topics/squareHotTopicsCollector'
import { createSquareHotTopicsJob, SQUARE_HOT_TOPICS_SOURCE_ID } from './square-hot-topics/squareHotTopicsJob'
import { createDshAnalysisInvocation } from './analysis/analysisDshInvocation'
import { resolveDshRuntimeForRole } from './analysis/analysisDshRuntime'
import { dshAnalysisRoleForTrigger } from '../../contracts/analysisDshRoles'
import { processSquareHotTopicsBatch, type SquareHotTopicsAskPort } from './square-hot-topics/squareHotTopicsProcessing'
import { createSquareHotTopicsStore, squareHotTopicsStoragePolicy } from './square-hot-topics/squareHotTopicsStore'
import { setSquareHotTopicsReader } from './square-hot-topics/squareHotTopicsTool'
import type { IntelligenceModulePlatformHooks } from './intelligenceModuleContracts'

/**
 * `intelligenceModule` 的舆情装配（拆分 M4，2026-11-15，**只搬不改**）。
 *
 * 这一段决定「舆情库打不开时产品怎么办」：**不抛、不假装有数据**——`catch` 之后把 store 留成
 * `undefined`，对外出口里就不出现 `store/query/enrichment/scoring`，
 * 但设置读写照旧可用（设置是 JSON，和库无关）。这就是「读不到 ≠ 确实没有」那一条在这个模块的落法：
 * 少了库是**能力缺席**，不是「今天没有舆情」，两者在界面上走不同的状态。
 *
 * 与搬出来之前相比，**唯一差异是入参解构**：原先读闭包里的 `dataDir` / `pipeline` /
 * `structuredModelInvocation` /
 * `profileStore` / `hooks`，现在都由调用方显式传入（`hooks` 传的是**当前那份对象的值**，
 * 不是工厂去读模块级 `modulePlatformHooks` 变量）。
 */
/**
 * 舆情库打不开时的那一条结构化日志——**单独一个函数**，好让用例钉住「码与 marker 都在」。
 *
 * 用户 2026-12-03 报「每次刚启动都是读取失败」：原来 `catch { store = undefined }` 把原因吞了，
 * 日志里一条都没有，界面只剩一句通用文案。现在三种原因各有具名码，日志带 marker，界面按码分说法。
 */
export function reportNewsSentimentStorageFailure(error: unknown): NewsSentimentStorageReason {
  const reason = newsSentimentStorageReasonOfMessage(error instanceof Error ? error.message : String(error))
  console.error(JSON.stringify({
    marker: 'MI_NEWS_SENTIMENT_STORAGE_UNAVAILABLE',
    reason,
    detail: error instanceof Error ? `${error.name}:${error.message}` : String(error)
  }))
  return reason
}

export function createIntelligenceNewsSentiment(input: {
  dataDir: string
  pipeline: Parameters<typeof createNewsSentimentServices>[1]['pipeline']
  structuredModelInvocation: {
    invoke: Parameters<typeof createNewsSentimentServices>[1]['invoke']
    invokeText: Parameters<typeof createNewsSentimentServices>[1]['invokeText']
  }
  profileStore: Parameters<typeof createNewsSentimentServices>[1]['profileStore']
  hooks: IntelligenceModulePlatformHooks
  /** 见 `NewsSentimentAutoAnalysisRead`：卡片上「未触发：原因」的读口，缺省则那一行不出现。 */
  readAutoAnalysis?: Parameters<typeof createNewsSentimentServices>[1]['readAutoAnalysis']
  /** 平台注入的无头读页面（广场热门话题采集用）；缺省时那条采集按 `window-failed` 报码。 */
  readPlatformPage?: PlatformPageRead
  /** 作业运行时：热门话题的 30 分钟调度挂在它上面；缺省则只读不采集。 */
  jobRuntime?: JobRuntime
}) {
  const {
    dataDir, pipeline, structuredModelInvocation,
    profileStore, hooks, readAutoAnalysis
  } = input
  let newsSentimentStore: ReturnType<typeof createNewsSentimentSqliteStore> | undefined
  const newsSentimentSettingsStore = createNewsSentimentSettingsStore(
    createNewsSentimentSettingsJsonStorage(join(dataDir, 'intelligence-news-sentiment-settings.json'))
  )
  const newsSentimentFilePath = join(dataDir, newsSentimentStoragePolicy.fileName)
  // 测量期明证（用户 2026-12-09 放开额度）：启动打一条，写明放开了哪几条、怎么恢复。
  console.log(budgetObservationNotice())
  let storageReason: NewsSentimentStorageReason | undefined
  try {
    newsSentimentStore = createNewsSentimentSqliteStore(newsSentimentFilePath)
  } catch (error) {
    // A broken database must not take the rest of the product down; news sentiment stays unavailable.
    // **但原因不许再被吞**（用户 2026-12-03「每次刚启动都读取失败」）。
    storageReason = reportNewsSentimentStorageFailure(error)
    newsSentimentStore = undefined
  }
  const assembleNewsSentiment = (store: ReturnType<typeof createNewsSentimentSqliteStore>) =>
    createNewsSentimentServices(store, {
      pipeline,
      settingsStore: newsSentimentSettingsStore,
      invoke: structuredModelInvocation.invoke,
      ...(structuredModelInvocation.invokeText === undefined ? {} : { invokeText: structuredModelInvocation.invokeText }),
      ...(hooks.getAppLanguage === undefined ? {} : { getAppLanguage: hooks.getAppLanguage }),
      profileStore,
      hooks,
      /**
       * 默认接哪条读口（Chief 2026-11-27 定）：默认值住新闻模块自己这里，组合根只负责挂库。
       * 读口是晚绑定的——分析库在 `createIntelligenceRuntimes` 里才建出来，卡片模块在它之前构造；
       * 没挂上时它返回空 Map（「没有记录」），所以这里不会把「还没挂上」显示成「未触发」。
       */
      readAutoAnalysis: readAutoAnalysis ?? readNewsSentimentAutoAnalysis,
      dataDir
    })
  const newsSentimentPieces = newsSentimentStore ? assembleNewsSentiment(newsSentimentStore) : undefined
  const newsSentimentEnrichment = newsSentimentPieces?.enrichment
  const newsSentimentScoring = newsSentimentPieces?.scoring
  const newsSentimentQuery = newsSentimentPieces?.query
  const readNewsSentimentSettings = async (): Promise<NewsSentimentSettingsView> => {
    const settings = await newsSentimentSettingsStore.getSettings()
    const [providerState, modelDefaults] = await Promise.all([
      hooks?.getProviderState?.().catch(() => undefined) ?? Promise.resolve(undefined),
      hooks?.getModelDefaults?.().catch(() => undefined) ?? Promise.resolve(undefined)
    ])
    const resolution = resolveNewsSentimentModel({
      settings,
      modelDefaults: modelDefaults ?? null,
      providers: providerState?.providers ?? []
    })
    const fastResolution = modelDefaults?.fastModelId
      ? resolveConfiguredModel({
          value: modelDefaults.fastModelId,
          providers: providerState?.providers ?? [],
          isModelAcceptable: (_provider, model) => model.capabilities.chat === true
        })
      : undefined
    return {
      settings,
      resolution,
      ...(fastResolution?.ok
        ? { defaultFastModel: { providerId: fastResolution.ref.providerId, modelId: fastResolution.ref.modelId, name: `${fastResolution.providerName} · ${fastResolution.modelName}` } }
        : {})
    }
  }
  const newsSentimentSettings = {
    get: readNewsSentimentSettings,
    save: async (patch: Partial<NewsSentimentSettings>) => {
      await newsSentimentSettingsStore.save(patch)
      return readNewsSentimentSettings()
    }
  }
  /**
   * 币安广场热门话题：独立库 + 30 分钟调度（用户 2026-12-06 定），
   * **跟随 `binance-square-news` 源开关**：源启用时注册、停用时注销——读者关掉那个站点，
   * 就不该还有隐藏窗口替他去开它。handler 里复查开关只是第二道防线。
   */
  const squareHotTopicsStore = createSquareHotTopicsStore(join(dataDir, squareHotTopicsStoragePolicy.fileName))
  const squareHotTopicsCollector = createSquareHotTopicsCollector({
    readPage: input.readPlatformPage,
    now: () => new Date().toISOString(),
    publish: (capture) => squareHotTopicsStore.replaceCapture(capture)
  })
  /**
   * 热点线第二段：批量分类与三段解读都走**申猴**（`news-sentiment` 角色），一批一次调用。
   * 注入两个 port，处理层不认识 DSH；DSH 起不来时 port 返回具名码，所有待判话题留 pending。
   */
  // 用与分析线同一枚「申猴」角色：DSH 运行时按生肖 bot 的 agentId 取，`news-sentiment` 是模块 id 不是角色键。
  const hotTopicsRole = dshAnalysisRoleForTrigger('signal.news-sentiment.strong-story', 'news-sentiment')
  const hotTopicsInvocation = createDshAnalysisInvocation({
    resolveRuntime: async () => hotTopicsRole === undefined ? undefined : await resolveDshRuntimeForRole(hotTopicsRole.agentId),
    timeoutMs: 90_000
  })
  // 封闭字段（币种/事件类/重要性/受众）走本地评分模型，复用评分链同一份模型解析与 invokeText；
  // 「为什么值得看」与三段解读是判断，走申猴。用户 2026-12-09：不许让分类问题占申猴。
  const askLocal = createNewsSentimentLocalAsk({
    getSettings: () => newsSentimentSettingsStore.getSettings(),
    ...(hooks.getProviderState === undefined ? {} : { getProviderState: hooks.getProviderState }),
    ...(hooks.getModelDefaults === undefined ? {} : { getModelDefaults: hooks.getModelDefaults }),
    ...(structuredModelInvocation.invokeText === undefined ? {} : {
      invokeText: async (request: Parameters<NewsSentimentLocalTextInvoke>[0]) => {
        const result = await structuredModelInvocation.invokeText!(request)
        if (!result.ok) return { ok: false as const, errorCode: result.errorCode }
        return 'text' in result ? { ok: true as const, text: result.text } : { ok: false as const, errorCode: 'model-unavailable' }
      }
    })
  })
  // 逐问纯文本；判断类（why/解读）每问一次 DSH 文本调用，代码拼记录（不许要 JSON）。
  const askAgent: SquareHotTopicsAskPort = async (messages) => {
    const result = await hotTopicsInvocation.invokeText({
      taskId: `square-hot-topics:${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      messages: messages.map((message) => ({ role: message.role, content: message.content })),
      timeoutMs: 90_000
    })
    return result.ok ? { ok: true, text: result.text } : { ok: false, code: result.errorCode }
  }
  const squareHotTopicsJob = input.jobRuntime === undefined ? undefined : createSquareHotTopicsJob({
    jobRuntime: input.jobRuntime,
    collect: () => squareHotTopicsCollector.collect(),
    process: async () => {
      const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) =>
        hooks?.log?.(level, message, fields)
      // 第一段：本地分类/打分（封闭字段）。「为什么值得看」与三段解读不在这里逐条叫申猴——
      // 交给下面的巡榜一轮一次调用；这里给一个 not-requested 口，避免逐话题烧云端。
      const notRequested: SquareHotTopicsAskPort = async () => ({ ok: false, code: 'not-requested' })
      const processed = await processSquareHotTopicsBatch({
        store: squareHotTopicsStore,
        askLocal,
        askAgent: notRequested,
        now: () => new Date().toISOString(),
        log
      })
      // 第二段：巡榜（无变化且无值得深读 → 零调用，只落摘要；否则一轮一次申猴）。
      // 本地模型这一轮不可用时把码带过去：那一行的判读是「没判」，不是「没变化」。
      await runSquareHotTopicsPatrol({
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        log,
        ...(processed.localFailure === undefined ? {} : { localModelFailure: processed.localFailure })
      })
      // 第三段：每日三次综述（8/12/18，读者时区；按本地日期+时段去重、落库可读、不推送）。
      await runSquareHotTopicsDailySummary({
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        timeZone: hooks.getTimeZone(),
        log
      })
    },
    isEnabled: async () => (await profileStore?.resolveProfile(SQUARE_HOT_TOPICS_SOURCE_ID))?.enabled === true,
    // 注册表状态与注册失败都要留痕：2026-12-06 那次一次没跑，日志里一个字都没有。
    log: (entry) => hooks?.log?.(entry.level, entry.message, entry.fields),
    /** 从没抓到过、或上一次成功已过一个周期：注册完立刻补一次。 */
    catchUpDue: () => {
      const latest = squareHotTopicsStore.readLatest(new Date().toISOString())
      return latest === undefined || latest.stale
    }
  })
  squareHotTopicsJob?.start()
  // 启动完成后按**当前**开关落一次注册表——不能只在「开关变化」时才 sync（冷启动会永远不注册）。
  // 两件事**各包各自的 catch**（2026-12-06 第二次事故）：上一版一个大 catch 把 catchUp 的异常
  // 也一起吞了，注释却写着「sync 已经写过日志」——补跑失败因此从头到尾没有落痕。
  void (async () => {
    try {
      await squareHotTopicsJob?.sync()
    } catch {
      // `sync()` 注册失败时自己已经写过 state=failed 的日志；这里只保证不拖住启动。
    }
    try {
      await squareHotTopicsJob?.catchUp()
    } catch (error) {
      // 补跑本身在 job 里已经记过结局；这一层兜的是「连 catchUp 调用都抛了」的最外层。
      hooks?.log?.('warn', 'Square hot topics catch-up failed', {
        marker: 'mi.square-hot-topics.capture',
        state: 'failed',
        reason: error instanceof Error ? error.name : 'Error'
      })
    }
  })()
  /* 工具读的是这一份库（晚绑定：工具在模块组装之前就注册了）。 */
  setSquareHotTopicsReader((now) => squareHotTopicsStore.readLatest(now))

  // 一份可更新的出口：读者重建把库换成新的以后，IPC / Agent 读到的是同一份新服务。
  const newsSentimentExposure = {
    settingsStore: newsSentimentSettingsStore,
    /** 库打不开时的具名原因；库正常时是 `undefined`。界面按它分三种说法。 */
    ...(storageReason === undefined ? {} : { storageReason }),
    ...(newsSentimentStore ? { store: newsSentimentStore } : {}),
    ...(newsSentimentEnrichment ? { enrichment: newsSentimentEnrichment } : {}),
    ...(newsSentimentScoring ? { scoring: newsSentimentScoring } : {}),
    ...(newsSentimentQuery ? { query: newsSentimentQuery } : {}),
    settings: newsSentimentSettings,
    rebuildStorage: (): { quarantinedCopy?: string } => {
      throw new Error('news-sentiment-storage-unavailable')
    }
  }
  /* 后两件是「作业依赖」要的能力（M5 会随作业注册搬走）；重建那一笔要 `assembleNewsSentiment`
     与路径。库没打开时前两件是 undefined——这里不伪造空实现。 */
  return {
    newsSentimentExposure,
    /** 源开关变化时由装配处调它：注册/注销那条 30 分钟定义。 */
    squareHotTopics: Object.freeze({
      sync: async () => { await squareHotTopicsJob?.sync() },
      collect: () => squareHotTopicsCollector.collect(),
      /** 巡榜/综述只读视图（IPC 用）：change_json 在这里解析成数组，界面不再碰字符串。 */
      readPatrol: () => ({
        rounds: squareHotTopicsStore.listPatrolRounds().map((round) => {
          let change: { newTopics: string[]; dropped: string[]; surges: string[] } = { newTopics: [], dropped: [], surges: [] }
          try {
            const parsed = JSON.parse(round.changeJson) as Partial<typeof change>
            change = {
              newTopics: Array.isArray(parsed.newTopics) ? parsed.newTopics : [],
              dropped: Array.isArray(parsed.dropped) ? parsed.dropped : [],
              surges: Array.isArray(parsed.surges) ? parsed.surges : []
            }
          } catch {
            change = { newTopics: [], dropped: [], surges: [] }
          }
          return {
            at: round.at,
            change,
            agentCalled: round.agentCalled,
            ...(round.interpretation === undefined ? {} : { interpretation: round.interpretation }),
            postWorthySnapshot: round.postWorthySnapshot,
            ...(round.failureCode === undefined ? {} : { failureCode: round.failureCode })
          }
        }),
        dailySummaries: squareHotTopicsStore.listDailySummaries()
      })
    }),
    assembleNewsSentiment,
    newsSentimentFilePath,
    newsSentimentStore,
    newsSentimentEnrichment,
    newsSentimentScoring
  }
}
