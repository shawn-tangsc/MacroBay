/**
 * 舆情可见面的视图形状与客户端读口（2026-12-19）。
 *
 * 这些形状**随渲染代码走**：渲染在能力包里，形状就必须在包里；产品只负责构造，
 * 三处产品文件原位再导出，消费者零改动、也不留两份定义。
 *
 * 边界（架构师裁定）：
 * - 只搬**视图形状**；`NewsInterpretationRequestResult`、`NotReadyCode`、`FailedCode`、
 *   `InsufficientReason` 与 `isNewsInterpretationReadInput` 留产品（IPC 写端点与主进程语义）。
 * - `NewsInterpretationPort` 只声明读；写端点等真接线时另笔定窄结果。
 * - 能力包内零产品 import：本文件对 `../../../`、`@products/` 必须 0 命中。
 */
import type { NewsPolarity, NewsSentimentRecord, NewsSentimentSymbol, NewsSentimentWindow } from '../schema/newsSentiment'
import type { NewsSentimentAutoAnalysisView } from '../news-sentiment/newsSentimentAutoAnalysis'
import type { NewsSentimentSourceReadiness } from '../schema/newsSentiment'
import type { NewsSentimentStorageReason } from './newsSentimentStorage'

export type NewsSentimentClientPort = Readonly<{
  query: (input: unknown) => Promise<NewsSentimentUnavailableView>
  getItem: (input: Readonly<{ itemId: string; asOf: string }>) => Promise<NewsSentimentItemDetail | undefined>
  getPatrol: () => Promise<unknown>
  getSettings: () => Promise<unknown>
  saveSettings: (patch: unknown) => Promise<unknown>
  rescore: () => Promise<{ queued: boolean }>
  rebuild: () => Promise<{ queued: boolean; quarantinedCopy?: string }>
}>

/** 解读读口：**只声明读**。写端点（请求一次解读）留产品，另笔定窄结果。 */
export type NewsInterpretationPort = Readonly<{
  read: (itemId: string) => Promise<NewsInterpretationReadView>
}>

export type NewsSentimentItemView = {
  itemId: string
  title: string
  /**
   * 中文标题（2026-12-07 用户改口径）：评分**同一次**模型调用顺带产出 `titleZh`，落
   * `news_sentiment.title_zh`；有译文就显示中文标题，没有就缺席、调用方回落原文。
   *
   * `titleLocale` 是**这条记录评分时的界面语言快照**（`scored_language`）：中文界面产出的译文是
   * `'zh-CN'`，旧行没有快照时按 `'zh-CN'`（那一代只产出中文）；`dailyBriefingNewsItem.ts` 用它判
   * 「译文是不是本期语言」——英文版会因语言不符回落原文，不会把中文标题混进英文版。
   * 正文翻译仍不做（2026-12-06）。
   *
   * **调用方取标题必须走 `newsTitleLanguage.usableTranslatedTitle`**（语言一致才用译文），
   * 不许直接 `displayTitle ?? title`——英文界面会因此显示中文（2026-12-07 界面设计不签那一案）。
   */
  displayTitle?: string
  /** `displayTitle` 的语言；缺席＝未知，绝不写成「本期语言」。 */
  titleLocale?: string
  sourceId: string
  sourceName: string
  url?: string
  publishedAt: string
  scoredAt: string
  polarity: NewsPolarity
  /** 评分链 2026-12-13 起停写；老行仍有，新行缺席，下游缺席就不显示。 */
  strength?: number
  /** 置信可缺席（四问链路不问它）：缺席＝不可得，下游不显示，不补 50/0。 */
  confidence?: number
  symbols: NewsSentimentSymbol[]
  reasonCode: string
  evidenceQuote?: string
  /** 受众标签（2026-12-09，开放文本）：详情与列表各显示一个小标签，缺就不显示。 */
  audienceTag?: string
  /** 判定理由（结论句）：详情页显示一行，缺就不显示这一行；列表不显示。 */
  reasonText?: string
  /** 理由问的结局（`done` / `failed:<码>`）：用来区分「没问」与「问了没拿到」。 */
  reasonState?: NewsSentimentRecord['reasonState']
  /** 中文标题的结局：英文界面 `not-needed`——界面据此回落原文，不写「未翻译」。 */
  titleTranslationState?: NewsSentimentRecord['titleTranslationState']
  /** 评分那一刻的界面语言快照；显示按它判，不按当前界面语言现算。 */
  scoredLanguage?: NewsSentimentRecord['scoredLanguage']
  engine: 'model' | 'rules'
  modelRef?: string
  promptVersion?: string
  caveats: string[]
  /**
   * 这条新闻的**自动分析**到哪一步、没跑是因为哪一条（用户 2026-11-27 定）。被模块闸拒的新闻
   * 没有运行记录，时间轴上没有它那一行，所以解释落在卡片上；`not-triggered` 才带原因码。
   *
   * 没有记录时整个字段缺省——「不知道它为什么没跑」不许印成「未触发」。
   */
  autoAnalysis?: NewsSentimentAutoAnalysisView
}

export type NewsSentimentView = {
  state: 'available' | 'empty' | 'unavailable'
  asOf: string
  generatedAt: string
  window: NewsSentimentWindow
  summary?: {
    label: 'positive' | 'negative' | 'neutral' | 'mixed'
    score: number
    itemCount: number
    directionalCount: number
    neutralCount: number
    sourceBreakdown: Record<string, number>
    latestItemAt?: string
    engineMix: { model: number; rules: number }
    lastScoredAt?: string
  }
  items: NewsSentimentItemView[]
  /** Every source with rows in this window, before direction/source filters or routine filtering. */
  availableSources?: { sourceId: string; sourceName: string }[]
  caveats: string[]
  /**
   * What the four sources behind the feed are doing, so the card can name the cause of an empty
   * window instead of printing "no data" for five different situations. Absent when the reader did
   * not wire one; the card then falls back to the window-only wording.
   */
  readiness?: NewsSentimentSourceReadiness
  /**
   * The newest judgment on record at `asOf`, whatever window was asked for. Two readers share this
   * one value on purpose: the `stale` empty state ("nothing in this window, something earlier") and
   * the card's age badge ("what you are looking at is already old").
   */
  latestKnownItemAt?: string
  /**
   * 窗口内有新闻、但**一条判定都没有**的条数（2026-11-18）。
   *
   * 只有它才能把「这段时间没有相关消息」与「有新条目、但都还没判」分开：两者在界面上都是空列表，
   * 但一个是事实、另一个是我们没判出来。为 0 或没有该栏时，卡片只按原来那几种原因说话。
   */
  unjudgedInWindow?: number
  /**
   * 为什么没判出来：模型没开、模型不可用，还是不好说（例如评分轮次还没跑到）。只用于空态那句
   * 「为什么空」，不参与任何判定。
   */
  unjudgedCause?: 'model-off' | 'model-unavailable'
  /**
   * 打分模型**连续不可用**的轮数与起点（2026-12-11：静默 9 小时那次）。
   *
   * 值来自持久状态表（评分侧每轮写、这里只读），**不在组件里再算一遍**；
   * 只在轮数达到 3（`NEWS_MODEL_UNAVAILABLE_ALERT_ROUNDS`）时给，卡片的可见文案由界面签字后接。
   */
  /** 打分模型连续暂停（≥3 轮）：两句按 cause 选，卡片不许自己算。 */
  modelUnavailable?: { rounds: number; since?: string; cause?: 'model-off' | 'model-unavailable' }
}

export type NewsSentimentItemDetail = NewsSentimentItemView & {
  bodyExcerpt?: string
  asOf: string
}

export type NewsSentimentUnavailableView = NewsSentimentView & { unavailableReason?: NewsSentimentStorageReason }

export type NewsInterpretationEvidenceScope = Readonly<{
  asOf: string
  dataCutoff: string
  factCount: number
  evidenceRefCount: number
  domains: readonly string[]
}>

export type NewsInterpretationLastRun = Readonly<{
  runId: string
  status: 'failed' | 'invalid-output' | 'cancelled' | 'stale' | 'superseded'
  failureCode: string | null
  /** 运行结束时刻；旧记录可能只有排队时刻。 */
  finishedAt: string | null
}>

export type NewsInterpretationReadResult =
  | Readonly<{
    itemId: string
    state: 'none'
    /** 此刻会冻结成的证据指纹；算不出来（这条建不出证据引用）时为 null。 */
    currentEvidenceFingerprint: string | null
    /** 指纹算不出来时的具名原因（`item-not-found`/`no-group`/`fingerprint-timeout`/上游码）。 */
    currentEvidenceFingerprintReason?: string
    /** 最近一次按条运行失败了才有：界面据此显示失败态并给重试，而不是停在「正在生成」。 */
    lastRun?: NewsInterpretationLastRun
  }>
  | Readonly<{
    itemId: string
    state: 'in-flight'
    runId: string
    currentEvidenceFingerprint: string | null
    /** 指纹算不出来时的具名原因（`item-not-found`/`no-group`/`fingerprint-timeout`/上游码）。 */
    currentEvidenceFingerprintReason?: string
  }>
  | Readonly<{
    itemId: string
    state: 'available'
    runId: string
    /** 正文的入口：`getSummary({ id })` 收的就是它。 */
    summaryId: string
    generatedAt: string
    snapshotHash: string
    dataAsOf: string
    evidenceScope: NewsInterpretationEvidenceScope
    evidenceFingerprint: string
    currentEvidenceFingerprint: string | null
    /** 指纹算不出来时的具名原因（`item-not-found`/`no-group`/`fingerprint-timeout`/上游码）。 */
    currentEvidenceFingerprintReason?: string
    /** 触发事实在快照里的显示名（标题）。界面按 `subjectLabel ?? subject` 取值。 */
    subjectLabel?: string
  }>

export type NewsInterpretationReadView =
  | NewsInterpretationReadResult
  | Readonly<{ state: 'unreadable'; itemId: string }>
