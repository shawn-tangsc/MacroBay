/**
 * 分析详情 / 时间轴的**视图形状与读接口**：IPC 回来的载荷在渲染层长什么样。
 *
 * 2026-11-28 从 `marketAnalysisTimelineClient` 整块搬出来（那个文件 246 行、基线 244，只许变小）：
 * 声明全部原样搬，客户端只留「调 IPC + 交给校验器」。对外路径不变——
 * `marketAnalysisTimelineClient` 仍把这些名字原样转出，调用点一处不用改。
 */
import type { AnalysisConclusion, AnalysisConclusionDirection } from '../../../contracts/marketAnalysisContracts'
import type { ModuleSignalModuleId } from '../../../contracts/moduleSignal'
import type { AnalysisManualRunTarget } from '../../../contracts/analysisRunTargets'
import type { MarketAnalysisTimelineReadFailure } from './marketAnalysisTimelineReadFailure'

/** Structured "what changed" for a run, safe for the renderer. */
export type MarketAnalysisChangeView = Readonly<{
  /**
   * Present only when an older service sent the compact encoding. The view is
   * rendered from `facts`, and the encoding is unbounded in size (a large diff
   * reaches tens of thousands of characters), so it is never required.
   */
  summary?: string
  facts: readonly Readonly<{
    domain: string
    subject: string | null
    /** The fact's own name when `subject` is only its kind; absent on older snapshots. */
    subjectLabel?: string | null
    metric: string
    unit: string | null
    kind: 'added' | 'removed' | 'changed'
    previousValue: string | number | null
    value: string | number | null
  }>[]
  missingDomainsAdded: readonly string[]
  missingDomainsRemoved: readonly string[]
  caveatsAdded: number
  caveatsRemoved: number
  evidenceRefsAdded: number
  evidenceRefsRemoved: number
}>

export type MarketAnalysisAttempt = Readonly<{ id: string; status: string; failureCode: string | null; queuedAt: string; evidenceCount: number }>

export type MarketAnalysisTimelineEntry = Readonly<{
  /** 日报行才有：点它打开的是那一期日报，不是分析详情。 */
  briefingRef?: Readonly<{ editionDate: string; periodId: string }>
  /** 日历播报行才有：点它去日历看那一场，不是分析详情。 */
  broadcastRef?: Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto'; tier: MarketAnalysisBroadcastTier; itemCount: number }>
  id: string
  eventGroupId: string
  analysisRunId: string | null
  kind: 'event' | 'analysis' | 'review' | 'prediction-update' | 'system'
  /** 还没发布或没跑成：`running` / `failed`（不用 `pending`——那是预测条目的「待验证」）。 */
  status: 'published' | 'stale' | 'superseded' | 'running' | 'failed'
  /** 同一次运行不变的键：`running` → `published`/`failed`，界面靠它就地换状态；缺省退 `analysisRunId ?? id`。 */
  runKey?: string
  /** 运行自己的失败码（只对 `failed` 行有意义）；未知码由界面兜一句「解析失败」，不印码。 */
  failureCode?: string | null
  /**
   * 失败明细码（`dialogue-<哪一问>:<什么原因>[:<命中的值>]`）：有它就说清「哪一问、哪个数」，
   * 没有才退回按粗码取一句通用话（用户 2026-12-08 07:3x）。
   */
  failureDetailCode?: string
  /**
   * 这一版是谁写的（角色键，如 `zodiac-rooster`）。三态：字段缺席＝上一版主进程（不知道）；
   * `null`＝产品侧作者；有值＝那只生肖 bot。界面按它拼「🐔 酉鸡 · 定时盘口 这一版」。
   */
  authorRoleKey?: string | null
  occurredAt: string
  summaryRef: string | null
  safeTitle: string
  safeExcerpt: string | null
  /**
   * 正文四段（结论 / 论据 / 判断 / 操作建议），**每段一段自然话、不带标签**。
   * 缺省＝旧记录只有一句摘要，行里照旧印那一句。
   */
  narrativeSections?: readonly string[]
  /** 芯片的置信度（方向在 `direction` 上）。 */
  narrativeConfidence?: '高' | '中' | '低'
  /** Language-neutral direction key published with the entry, when the summary has one. */
  direction?: AnalysisConclusionDirection | null
  version: number
  /** Why the newest automatic decision happened, or why it did not; tokens only. */
  triggerStatus: MarketAnalysisTriggerStatus | null
  /**
   * 行上那句「触发：…」的依据（用户 2026-12-07）：**与详情同一个函数、同一份账本证据**。
   * 旧主进程不带这一列，渲染层回退到 `triggerStatus.signalBasis`（历史行照旧能读）。
   */
  triggerBasis?: Readonly<{
    ruleId: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    dataDay?: string
  }>
  /**
   * 这次运行属于哪个模块（徽记的唯一来源）。三态原样透传：
   * 有值＝模块信号触发；`null`＝新行但没有模块归属；缺席＝上一版写下的行，确实不知道。
   * 渲染层只读它，**不许**再从 `triggerKey` 里解析模块。
   */
  moduleId?: ModuleSignalModuleId | null
  /**
   * 这次运行**自己的**触发键（`mi_analysis_runs.trigger_key`）。
   *
   * 只在模块缺席（null）时用来判 `schedule.*` / `manual.*` 两种非模块触发；它不是模块来源，
   * 不带模块信息。旧主进程没有这个字段。
   */
  triggerKey?: string
  /** Which kind of event this row belongs to; null against an older main process. */
  groupType: string | null
  /** The group's own subject, so two rows published seconds apart are told apart. */
  groupSubject: string | null
}>

export type MarketAnalysisTriggerStatus = Readonly<{
  triggerKey: string
  reasonCode: string
  decidedAt: string
  /** Which open a session-slot run served, and whether it started visibly late (a catch-up). */
  slotOpenAt?: string
  slotDelayed?: boolean
  /**
   * 规则信号那几行的依据（用户 2026-12-07：「触发也要说明，刚刚发生了什么事儿」）：
   * 哪条规则 + 哪个数据日 + 关键读数。证据里没有读数就只写规则名与数据日，绝不补数。
   */
  signalBasis?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
  }>
}>


/**
 * 日报那一行（架构师 2026-12-04 签）：**不是分析行**——没有组、没有运行，身份只在 `briefingRef`。
 * 一期一条，不按语言拆行。
 */
export type MarketAnalysisBriefingEntry = Readonly<{
  id: string
  kind: 'briefing'
  status: 'published' | 'failed'
  occurredAt: string
  eventGroupId: null
  analysisRunId: null
  summaryRef: null
  safeTitle: string
  safeExcerpt: string | null
  version: 1
  runKey: string
  category: 'dailyBriefing'
  briefingRef: Readonly<{ editionDate: string; periodId: string }>
  failureCode: string | null
}>

/**
 * 日历播报那一行（用户 2026-12-04：丑牛播报也要在「十二生肖殿」看到）：**不是分析运行**——
 * 播报提交成功后由日历线记一行，没有组、没有运行，身份在 `broadcastRef`。
 */
export type MarketAnalysisBroadcastEntry = Readonly<{
  id: string
  kind: 'broadcast'
  status: 'published'
  /** 提交时刻：这一行在殿上的位置按它排。 */
  occurredAt: string
  eventGroupId: null
  analysisRunId: null
  summaryRef: null
  safeTitle: string
  /** 播报正文的摘要（首行/前两行）；空就不画那一行。 */
  safeExcerpt: string | null
  version: 1
  runKey: string
  category: 'calendarBroadcast'
  /** 这一行指向的那一场播报：手动还是自动、哪一档、播的是哪个发布时刻、几条。 */
  broadcastRef: Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto'; tier: MarketAnalysisBroadcastTier; itemCount: number }>
}>

/**
 * 播报的一次尝试（复盘用，Chief 2026-12-09）。
 *
 * **它不表示「已发布」**：`submitState` 如实带着，失败的尝试只出现在这个类型所在的那一栏。
 * 已发布那一栏（`broadcasts`）永远只来自日历线的 `list`（delivered），两者不混。
 */
export type MarketAnalysisBroadcastAttempt = Readonly<{
  id: string
  /** 提交时刻（与已发布那一行同一个口径）。 */
  occurredAt: string
  triggerMode: 'manual' | 'auto'
  tier: MarketAnalysisBroadcastTier
  scheduledAt: string
  itemCount: number
  /** 这一批列出来的对象名（逐条）：行里写「第一条 等 N 条」，不只剩一个数。 */
  items: readonly string[]
  /** 这一批的摘要；没有就是 `null`（不写空串冒充「有摘要」）。 */
  summary: string | null
  submitState: 'delivered' | 'failed'
  /** 失败原因码；只有失败行有，其余为 `null`。 */
  failureCode: string | null
}>

/** 播报档位（与播报侧同一套闭集：四档节奏 + 手动那一条）。 */
export const marketAnalysisBroadcastTiers = Object.freeze(['24h', '2h', '1h', '10min', 'manual', 'daytype', 'other'] as const)
export type MarketAnalysisBroadcastTier = (typeof marketAnalysisBroadcastTiers)[number]

export type MarketAnalysisRequestRefusalView = Readonly<{
  id: string
  occurredAt: string
  triggerKey: string
  moduleId: string | null
  reason: string
  errorCode: string
  sentenceKey: string
}>

export type MarketAnalysisTimelinePage = Readonly<{
  schemaVersion: 1
  items: readonly MarketAnalysisTimelineEntry[]
  /** 日报那一栏：**缺席＝读不到**（走错误态）；空数组＝这段确实没有日报。 */
  briefings?: readonly MarketAnalysisBriefingEntry[]
  /** 日历播报那一栏：同样的规矩——缺席＝读不到，空数组＝这段确实没有播报。 */
  broadcasts?: readonly MarketAnalysisBroadcastEntry[]
  /**
   * 播报的**全部尝试**（复盘用，Chief 2026-12-09）：含失败那一行与失败码。
   * 与 `broadcasts` 是两个键——已发布那一栏只认 `broadcasts`，失败尝试永远不混进去。
   */
  broadcastAttempts?: readonly MarketAnalysisBroadcastAttempt[]
  /**
   * 请求被拒的行（用户 2026-12-07）：被拒的那一次**没有运行**，所以它不是时间轴条目，
   * 只挂在失败页上、与运行失败分开显示。缺席＝这一版主进程没有这一栏。
   */
  refusals?: readonly MarketAnalysisRequestRefusalView[]
  nextCursor: string | null
}>

export type MarketAnalysisTimelineDetail = Readonly<{
  run: Readonly<{
    id: string
    eventGroupId: string
    analysisPhase: 'initial' | 'review' | 'correction'
    status: 'queued' | 'running' | 'succeeded' | 'invalid-output' | 'failed' | 'cancelled' | 'stale' | 'superseded'
    asOf: string
    dataCutoff: string
    evidenceCount: number
    /**
     * 这次运行的触发键（`mi_analysis_runs.trigger_key`）。可选：老记录与老主进程都没有它，
     * 缺席只意味着这屏不显示「因为什么触发」，不能连累整张详情。
     */
    triggerKey?: string
    /** 与时间轴行同一份三态（徽记取数的唯一来源）；旧主进程不带。 */
    moduleId?: ModuleSignalModuleId | null
    /**
     * 复盘/修正那一屏的「首份完成时刻」（服务端算好）。
     * 缺席＝服务端还没带这一列或首份没跑成，此时只写「本次为复盘」，不编时间。
     */
    initialRunCompletedAt?: string
    /**
     * 这次运行的触发依据：账本证据里的规则 id 与判定当时的读数。
     *
     * 缺席＝老记录、定时盘口、读者重跑这些本来就没有证据的运行——界面写「这次没记录触发依据」，
     * 不按今天的常量补算（阈值会变，重算就是把昨天那行用今天的线描述）。
     */
    triggerEvidence?: Readonly<{ ruleId?: string; values: Readonly<Record<string, number>> }>
    /**
     * 本次分析实际用到的数据源（按 sourceId 去重，名字取自冻结快照）。
     *
     * 缺席＝这一屏没有可列的数据源——整行不渲染，不画一个空的「数据来源：」。
     * 某一路这次读不到，它本来就不在快照的证据里，因此不进这份列表；它该出现在结论的缺口里
     * （哪一路、什么原因），由写入摘要的那一侧负责，不在这里补。
     */
    dataSources?: readonly Readonly<{
      sourceId: string
      /** 人话名：登记过的取来源注册表的 displayName，没登记的退回 id 原样。 */
      label: string
      /** 注册表里有没有这个源。false 时界面照原样显示 id 并标「未登记的来源」，不静默丢。 */
      registered: boolean
    }>[]
    /**
     * 这次运行为什么失败，到**规则/段落**那一层（`shape:knownFacts`、`fact-evidence-mismatch`、
     * `http-429` 这类写入侧的事实码）。
     *
     * 可选：老主进程还没带这一列，缺席只意味着「这次没有记录具体原因」，细节屏仍要能打开。
     * 界面不直接印这个码，由 `analysisFailureReasons` 读成可解释的句子。
     */
    failureDetailCode?: string
    /** Structured "what changed" for this run's snapshot; null when unavailable. */
    change: MarketAnalysisChangeView | null
  }>
  summary: Readonly<{
    id: string
    version: number
    /** Legacy summaries published before the structured conclusion existed. */
    eventAssessment?: string
    /** Current summaries: language-neutral direction key plus prose fields. */
    conclusion?: AnalysisConclusion

    knownFacts: readonly Readonly<{ statement: string }>[]
    transmissionHypotheses: readonly Readonly<{ statement: string }>[]
    marketReaction: readonly Readonly<{ statement: string }>[]
    supportingEvidence: readonly Readonly<{ statement: string }>[]
    counterEvidence: readonly Readonly<{ statement: string }>[]
    nextCatalysts: readonly Readonly<{ statement: string }>[]
    /**
     * One operation direction per horizon. Optional: a summary published before this field existed
     * simply renders without the block, and it must not turn the whole detail into "unavailable".
     */
    directions?: readonly Readonly<{ horizon: string; direction: string; rationale: string; confidence: string }>[]
    /**
     * 情景：模型被要求写「什么情况下我错了」，这一段就是那条口径落在界面上的地方。
     * 可选：旧摘要照样有 `scenarios`（它一直是必填段），但读不到条目形状时整段不出现，
     * 不许因为这一段把整份详情判成不可读。
     */
    scenarios?: readonly Readonly<{
      asset: 'BTC' | 'ETH'
      horizon: string
      baseCase: string
      conditions: readonly string[]
      /** 失效条件的那句话（结构记录已取出 `statement`；旧记录本身就是一句话）。 */
      invalidation: string
    }>[]
    evidenceCount: number
    dataCaveats: readonly string[]
    createdAt: string
    /** v2 摘要记录正文的生成语言；旧记录没有这个字段。 */
    proseLanguage?: 'zh-CN' | 'en-US'
    /**
     * 盘口四段（用户 2026-12-06 21:3x）：过去 8 小时 / 原因 / 后面 8 小时预期 / 操作建议。
     * 可选：没有它的旧记录（以及别的档）仍按六块渲染——历史不回改。
     */
    sessionNarrative?: Readonly<{
      previous: string
      judgement: string
      expectation: string
      plan: string
      direction?: string
      confidence?: string
      /** 这四段是哪一档（2026-12-06）：缺省＝盘口那套；`calendar-event` 用发布解读的四个标题。 */
      kind?: 'session-open' | 'calendar-event' | 'market-state' | 'fear-greed' | 'positioning' | 'capital'
      /** 平静日短版（用户 2026-12-08）：只印「结论 + 观察点」两段，后两段为空。 */
      quiet?: boolean
      /**
       * 读数触发的依据（规则 id + 数据日 + 关键读数）：正文最开头那句「刚刚发生了什么」。
       * 手动触发没有它——手动也不许写「这次是你手动发起的」占正文。
       */
      trigger?: Readonly<{ ruleId: string; dataDay?: string; readings: readonly Readonly<{ key: string; value: number }>[]; revision?: Readonly<{ key: string; previous: number; current: number }>; retry?: boolean }>
    }>
    /** 盘口的两段动作；与四段并存，操作建议下各占一行。 */
    sessionPlan?: Readonly<{ suggested: string; avoid: string }>
  }>
  predictions: readonly Readonly<{
    id: string
    asset: 'BTC' | 'ETH'
    baseCase: string
    conditions: readonly string[]
    invalidation: string
    status: 'pending' | 'confirmed' | 'partially-confirmed' | 'invalidated' | 'expired' | 'insufficient-data'
    verificationDueAt: string
  }>[]
}>

/**
 * 失败行的详情：只有运行那一半（失败从来没有摘要）。
 *
 * 与 `MarketAnalysisTimelineDetail` 是两个成员而不是把 `summary` 改成可空：摘要那条路上有十几处
 * 读 `summary.id/version` 的地方（卡片、详情、发送回执），可空会把它们全部变成「可能为空」的
 * 噪音判断，而真正需要处理的只有失败这一档。界面按 `summary === null` 分叉。
 */
export type MarketAnalysisFailedRunDetail = Readonly<{
  run: MarketAnalysisTimelineDetail['run']
  summary: null
  predictions: readonly never[]
}>

export type MarketAnalysisRunDetail = MarketAnalysisTimelineDetail | MarketAnalysisFailedRunDetail

/** The switches the panel owns: whether the capability runs, and the model it may call. */
export type MarketAnalysisSettingsView = Readonly<{
  enabled: boolean
  providerId: string
  modelId: string
  updatedAt: string
}>

export type MarketAnalysisSettingsPatch = Readonly<{ enabled?: boolean; providerId?: string; modelId?: string }>

export type MarketAnalysisSettingsSaveResult =
  | { state: 'saved'; settings: MarketAnalysisSettingsView }
  /** `analysis-model-unconfigured` / `analysis-model-unavailable` are answers, not failures. */
  | { state: 'refused'; reason: 'model-unconfigured' | 'model-unavailable' | 'failed' }

export type MarketAnalysisTimelineClient = Readonly<{
  getSettings: () => Promise<MarketAnalysisSettingsView | undefined>
  saveSettings: (patch: MarketAnalysisSettingsPatch) => Promise<MarketAnalysisSettingsSaveResult>
  listTimeline: (input?: { cursor?: string }) => Promise<{ state: 'available'; page: MarketAnalysisTimelinePage } | { state: 'unavailable'; reason: MarketAnalysisTimelineReadFailure }>
  /**
   * 既有入口：`retryRunId` 重跑失败的那次；`mode: 'refresh'` 为同一事件组再分析一次；
   * `eventGroupId` 让「重新生成」指着读者正在看的那一组，而不是「最近一条」。
   */
  /**
   * `itemId` 与 `eventGroupId` 二选一：前者是「这一条入队了」，后者是「这一组整体重跑入队了」
   * （模块信号与定时盘口建的组没有条目，按组冻结——两者都不许抹成空字符串糊过去）。
   *
   * `moduleId`（用户 2026-12-07）：「立即分析」下拉里选的那条分析链路。不带＝盘口（酉鸡），
   * 与加下拉之前逐字一致；`mode: 'refresh'` 才带它（首次生成没有下拉）。
   */
  requestInitialAnalysis: (retryRunId?: string, mode?: 'initial' | 'refresh', eventGroupId?: string, moduleId?: AnalysisManualRunTarget) => Promise<
    | { state: 'queued'; itemId: string; preparing?: true }
    | { state: 'queued'; eventGroupId: string; preparing?: true }
    | { state: 'unavailable'; reason: 'not-eligible' | 'not-ready' | 'provider-not-ready' | 'insufficient-evidence' | 'internal-failure' | 'failed' | 'already-available' | 'weekly-already-ran' }
  >
  getLatestAttempt: () => Promise<MarketAnalysisAttempt | null>
  /**
   * 节点详情。成功/已发布的行有摘要；失败行只有运行那一半（`summary: null`）——
   * 它照样要读得出来，否则失败行永远没有「为什么」的入口。
   */
  getDetail: (entry: MarketAnalysisTimelineEntry) => Promise<{ state: 'available'; detail: MarketAnalysisRunDetail } | { state: 'unavailable' }>
}>
