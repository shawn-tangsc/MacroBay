/**
 * 酉鸡 · 跨资产策略师 —— 判断记录 / 版本 / 失效事件 / 盘中复判的纯类型与派生。
 *
 * 形状来源：`docs-private/zodiac/modules/酉鸡-跨资产策略师-技术契约-2026-12-23.md` §1–§4
 * （2026-12-26 三次修订）+ 产品口径 §12/§18。这里是浏览器安全纯值，不 import node。
 *
 * 约定：
 * - 一条判断记录 = 一次 08:00 定调（工作级 `recordId`），每次发布产出该记录的一个不可变 version；
 * - 状态（待核对 / 已失效 / 已到期）永远读侧派生，不写进记录、不单独存表；
 * - 失效事件、盘中异动、盘中复判只追加，不改写已发布版本。
 */

export const MARKET_OPEN_VERDICT_SCHEMA_VERSION = 1

export const VERDICT_HORIZONS = Object.freeze(['24h', '7d', '30d'] as const)
export type VerdictHorizon = (typeof VERDICT_HORIZONS)[number]

/** 期限：24h / 7d / 30d（产品 2026-12-23 定 1 月 = 30×24h）；常量只在 market-open 一处。 */
export const VERDICT_HORIZON_MS: Readonly<Record<VerdictHorizon, number>> = Object.freeze({
  '24h': 24 * 60 * 60 * 1_000,
  '7d': 7 * 24 * 60 * 60 * 1_000,
  '30d': 30 * 24 * 60 * 60 * 1_000
})

/** 新档盘次 id：08:00 一档（旧三场退场）。 */
export const VERDICT_SLOT_ID = 'open08' as const

/** 工作级记录 id / slotKey：`zodiac-rooster:open08:<UTC 日>`（沿用分析去重日的 UTC 日界）。 */
export function marketOpenRecordIdOf(utcDay: string): string {
  return `zodiac-rooster:${VERDICT_SLOT_ID}:${utcDay}`
}

/** 某一版某周期的到期时刻（UTC ISO）；从**实际发布时刻**起算。 */
export function verdictExpiresAtOf(publishedAt: string, horizon: VerdictHorizon): string {
  return new Date(Date.parse(publishedAt) + VERDICT_HORIZON_MS[horizon]).toISOString()
}

/** 「和上次比」/ 迟到分钟：`floor((publishedAt − scheduledFor) / 60s)`；不满 1 分钟为 0（读侧不标迟到）。 */
export function lateMinutesOf(publishedAt: string, scheduledFor: string): number {
  const diff = Date.parse(publishedAt) - Date.parse(scheduledFor)
  if (!Number.isFinite(diff) || diff <= 0) return 0
  const minutes = Math.floor(diff / 60_000)
  return minutes < 1 ? 0 : minutes
}

/** 判断状态闭集（每只标的 × 每周期各一份）：已失效 > 已到期 > 待核对。 */
export const VERDICT_STATUSES = Object.freeze(['pending-review', 'invalidated', 'expired'] as const)
export type VerdictStatus = (typeof VERDICT_STATUSES)[number]

export function verdictStatusOf(input: Readonly<{
  expiresAt: string
  invalidated: boolean
  now: string
}>): VerdictStatus {
  if (input.invalidated) return 'invalidated'
  const nowMs = Date.parse(input.now)
  const expiresMs = Date.parse(input.expiresAt)
  if (!Number.isFinite(nowMs) || !Number.isFinite(expiresMs)) return 'pending-review'
  return nowMs >= expiresMs ? 'expired' : 'pending-review'
}

export const VERDICT_DIRECTIONS = Object.freeze(['bullish', 'bearish', 'range', 'no-call'] as const)
export type VerdictDirection = (typeof VERDICT_DIRECTIONS)[number]

export const VERDICT_ALLOCATIONS = Object.freeze(['less', 'normal', 'more'] as const)
export type VerdictAllocation = (typeof VERDICT_ALLOCATIONS)[number]

export const VERDICT_INSTRUMENTS = Object.freeze(['btc', 'eth'] as const)
export type VerdictInstrument = (typeof VERDICT_INSTRUMENTS)[number]

export type PriceBasis = Readonly<{
  sourceId: string
  symbol: string
  kind: 'spot' | 'perp'
  quoteCurrency: 'USDT'
}>

/** 这一版判断的冻结运行时间线（真实时刻；旧版可缺）。 */
export type RunTimeline = Readonly<{
  schemaVersion: 1
  queuedAt: string
  startedAt: string | null
  /** 冻结快照的构建时刻（EvidenceSnapshot.createdAt，不是 asOf/dataCutoff）。 */
  snapshotFrozenAt: string
  /** 模型返回且形状校验通过、写库入口的时刻（与 publishedAt 同一值）。 */
  validatedAt: string
  publishedAt: string
  completedAt?: string | null
}>

export const PRICE_LEVEL_REFS = Object.freeze([
  'start-price', '24h-high', '24h-low', '7d-high', '7d-low', 'prior-high', 'prior-low'
] as const)
export type PriceLevelRef = (typeof PRICE_LEVEL_REFS)[number]

export const PRICE_CONFIRMATIONS = Object.freeze(['quote', '1h-close', 'utc-day-close'] as const)
export type PriceConfirmation = (typeof PRICE_CONFIRMATIONS)[number]

/** 读数引用（G1 条件里的读数键）；模型输出的 `readingRefs` 是快照 fact 句柄，二者不同。 */
export type ReadingRef = Readonly<{ capability: string; metric: string; subject: string }>

export type InvalidationCondition =
  | Readonly<{
    kind: 'price'
    instrument: VerdictInstrument
    confirmation: PriceConfirmation
    comparator: 'above' | 'below'
    levelRef: PriceLevelRef
    windowEnd: string
  }>
  | Readonly<{
    kind: 'reading-level'
    reading: ReadingRef
    comparator: 'above' | 'below'
    level: number
    windowEnd: string
  }>
  | Readonly<{
    kind: 'reading-change'
    reading: ReadingRef
    comparator: 'above' | 'below'
    delta: number
    windowEnd: string
  }>

export type KeyLevel = Readonly<{
  price: number
  basis: '24h-high' | '24h-low' | '7d-high' | '7d-low' | 'prior-high' | 'prior-low'
  observedAt: string
}>

export type Sigma20d = Readonly<{
  value: number | null
  sampleCount: number
  method: 'utc-day-close-returns-20d-v1'
  fromDay: string
  toDay: string
  resolution: '5m' | '1h' | 'mixed' | null
  missingReason?: string
}>

export const NO_CALL_CODES = Object.freeze([
  'price-unavailable', 'price-history-unavailable', 'sigma-unavailable'
] as const)
export type NoCallCode = (typeof NO_CALL_CODES)[number]

export const CONFIDENCE_REASON_CODES = Object.freeze([
  'aligned-and-complete', 'direction-opposite', 'missing-domains', 'inconsistent',
  'support-oppose', 'few-support', 'oppose-not-less'
] as const)
export type ConfidenceReasonCode = (typeof CONFIDENCE_REASON_CODES)[number]

export type NoCallReason =
  | Readonly<{ by: 'code'; codes: readonly NoCallCode[] }>
  | Readonly<{ by: 'model'; text: string }>

export type ResolvedInvalidation = Readonly<{
  condition: InvalidationCondition
  resolvedLevel?: number
  baseline?: Readonly<{ value: number; observedAt: string; sourceId: string }> | null
}>

export type HorizonVerdict = Readonly<{
  horizon: VerdictHorizon
  direction: VerdictDirection
  noCallReason: NoCallReason | null
  allocation: VerdictAllocation | null
  expiresAt: string
  invalidation: readonly ResolvedInvalidation[]
  watchpoints: readonly Readonly<{ text: string; windowEnd: string }>[]
}>

/** 模型写的「改口条件」（与失效条件分开，不监听、不推）。 */
export type FlipCondition = Readonly<{
  text: string
  toDirection: 'bullish' | 'bearish' | 'range'
  readingRefs: readonly string[]
}>

/** 「和上次比」：模型写 maintain/changed；无上一条/读不到时由代码置 first/unreadable。 */
export type ChangeSinceLast =
  | Readonly<{
    state: 'present'
    verdict: 'maintain' | 'changed'
    changed: readonly ('direction' | 'allocation' | 'keyLevels' | 'evidence')[]
    why: string
    readingRefs: readonly string[]
  }>
  | Readonly<{ state: 'first' }>
  | Readonly<{ state: 'unreadable'; reasonCode?: string }>

export type InstrumentVerdict = Readonly<{
  instrument: VerdictInstrument
  priceBasis: PriceBasis
  /** 起点价：核心价读不到（price-unavailable no-call）时**省略该字段**，不补 0；有价时必填。 */
  startPrice?: number
  sigma20d: Sigma20d
  neutralReturnBand: Readonly<{ upper: number; lower: number }> | null
  keyLevels: Readonly<{ above: KeyLevel | null; below: KeyLevel | null }>
  confidence: 'high' | 'medium' | 'low' | null
  confidenceReasons: readonly Readonly<{
    code: ConfidenceReasonCode
    missingDomains?: number
    supportDomains?: number
    opposeDomains?: number
  }>[]
  horizons: readonly HorizonVerdict[]
  why: Readonly<{ text: string; evidenceRefIds?: readonly string[]; readingRefs?: readonly string[] }>
  whatWouldChangeIt?: string
  /** 2026-12-26 新档（产品 §10.12）：代码冻结/透传，读侧渲染。 */
  impactOnInstrument?: string
  counterEvidence?: Readonly<{ text: string; readingRefs: readonly string[] }>
  weighBack?: string
  flipConditions?: readonly FlipCondition[]
  changeSinceLast?: ChangeSinceLast
  flags?: readonly Readonly<{ code: string; note?: string }>[]
}>

export type VerdictTransmission = Readonly<{
  links: readonly Readonly<{ text: string; readingRefs: readonly string[] }>[]
  dominantDriver: Readonly<{ text: string; readingRefs: readonly string[] }>
}>

export type RecordRevision = Readonly<{
  recordId: string
  slotKey: string
  version: number
  publishedAt: string
  scheduledFor: string
  dataCutoff: string
  runId: string
  snapshot: Readonly<{ id: string; sha256: string }>
  instruments: readonly InstrumentVerdict[]
  /** 这一版是不是手动刷新（「重新判断」）出的；读侧据此写「手动刷新 · HH:mm · 第 N+1 版」。 */
  manualRefresh?: boolean
  /** 当天的主线（跨资产传导，模型写、只挂一条，代码冻结）。 */
  transmission?: VerdictTransmission
  /** 这一版发布时的真实运行时间线（可选；旧版记录没有，读侧保持现行空态）。 */
  timeline?: RunTimeline
}>

/** 失效事件（只追加；`recordId+version+instrument+horizon` 至多一条 → 最早命中先赢）。 */
export type InvalidationEvent = Readonly<{
  recordId: string
  version: number
  instrument: VerdictInstrument
  horizon: '24h'
  conditionIndex: number
  triggeredAt: string
  confirmation: PriceConfirmation | 'reading'
  closeAt?: string
  observedAt: string
  observedValue: number
  sourceId: string
  /** 触发时冻结的读者面短句（条件短语 + 当时价格/读数；同一 `conditionSentence` 实现生成，页面/通知共用）。 */
  readable?: Readonly<{
    'zh-CN': Readonly<{ condition: string; observed: string }>
    'en-US': Readonly<{ condition: string; observed: string }>
  }>
}>

/** 待核对期间各条件的最新求值（临时行；监听作业自己清）。 */
export const INVALIDATION_CHECK_STATES = Object.freeze(['met', 'not-met', 'undetermined'] as const)
export type InvalidationCheckState = (typeof INVALIDATION_CHECK_STATES)[number]
export type InvalidationCheck = Readonly<{
  recordId: string
  version: number
  instrument: VerdictInstrument
  horizon: '24h'
  conditionIndex: number
  state: InvalidationCheckState
  reasonCode?: string
  observedAt?: string
  checkedAt: string
}>

/** 盘中异动事实（规则命中时写入；`dedupeKey` 唯一）。 */
export type IntradayAnomaly = Readonly<{
  anomalyId: string
  recordId: string
  version: number
  ruleId: string
  ruleVersion: string
  asset: VerdictInstrument | 'market'
  triggerKey: string
  dedupeKey: string
  createdAt: string
  reviewId?: string
  closeAt?: string
  observedAt?: string
  observedValue?: number
  threshold?: string
  facts?: Readonly<Record<string, unknown>>
}>

export const INTRADAY_REVIEW_STATUSES = Object.freeze(['pending', 'running', 'succeeded', 'failed'] as const)
export type IntradayReviewStatus = (typeof INTRADAY_REVIEW_STATUSES)[number]

export type StandingValue = 'holds' | 'not-holds' | 'unclear'

export type IntradayReviewOutput = Readonly<{
  schemaVersion: 1
  happened: Readonly<{ text: string; readingRefs: readonly string[] }>
  implication: Readonly<{ text: string; readingRefs: readonly string[] }>
  standing: readonly Readonly<{ instrument: VerdictInstrument; value: StandingValue }>[]
  watchNext: Readonly<{ text: string }>
}>

/** 盘中复判（附在 `{recordId, version}` 下的独立只读条目；不是版本、不改判断状态）。 */
export type IntradayReview = Readonly<{
  reviewId: string
  anomalyIds: readonly string[]
  recordId: string
  version: number
  triggerKey: string
  assetScope: VerdictInstrument | 'market'
  analysisRunId: string | null
  status: IntradayReviewStatus
  failureCode?: string
  output?: IntradayReviewOutput
  /** 本次复判快照的数据截止（读者面「数据到 HH:mm」）。 */
  dataCutoff?: string
  createdAt: string
  completedAt?: string
}>

/** 盘中异动规则类别（读者面 `{类别}没检查` 的键，与页面对应）。 */
export const INTRADAY_CHECK_CATEGORIES = Object.freeze(['price', 'macro', 'positioning', 'news'] as const)
export type IntradayCheckCategory = (typeof INTRADAY_CHECK_CATEGORIES)[number]

/** 监听作业对 `{recordId, version}` 最近一次异动检查的真实记录：什么时候查过、哪类没查。 */
export type IntradayWatchStatus = Readonly<{
  recordId: string
  version: number
  checkedAt: string
  uncheckedCategories: readonly IntradayCheckCategory[]
}>

/** 本次读数（冻结快照）块：该版生成时冻结的读数，发布后补到的不回填。 */
export type ReadingsDomainState = 'available' | 'missing' | 'unavailable' | 'empty' | 'closed' | 'disabled'

/** 依据页 7 张读数卡的固定分组（加日程卡；顺序即读者面顺序）。 */
export const READING_CARD_KEYS = Object.freeze(['rates', 'usd', 'gold', 'nasdaq', 'funding', 'capital', 'sentiment', 'calendar'] as const)
export type ReadingCardKey = (typeof READING_CARD_KEYS)[number]
export type ReadingFactGroup = ReadingCardKey | 'cross-asset' | 'other'

/**
 * 该版冻结事实的来源索引项（`readingRefs` 经校验后解析成 factId，读侧用它映射到
 * 可读读数名（metric/subject）、原主能力、来源与数据截至；不改 `readingRefs` 语义）。
 */
export type ReadingFactSource = Readonly<{
  factRef: string
  group: ReadingFactGroup
  metric: string
  subject: string
  /** 原主能力 id（macro-research / market-watch / derivatives / funds-ledger / sentiment / event-watch / market-open）。 */
  owner?: string
  sourceId: string
  sourceLabel?: string
  observedAt?: string
}>

export type ReadingsBlock = Readonly<{
  schemaVersion: 1
  asOf: string
  domains: readonly Readonly<{
    domain: string
    state: ReadingsDomainState
    items: readonly Readonly<{
      metric: string
      subject: string
      labelKey?: string
      value: number | string | null
      unit?: string
      observedAt?: string
      sourceId?: string
      sourceLabel?: string
      caveat?: string
      /** 该读数对应的冻结事实句柄（`readingRefs` 解析用）；旧版冻结块可缺。 */
      factRef?: string
    }>[]
  }>[]
  /** 该版冻结快照里全部事实（不含 meta 清单）的来源索引；不直接渲染为读数卡。 */
  facts?: readonly ReadingFactSource[]
}>

/** 图表冻结序列块：只存发布时抓到的真实序列；缺的按缺的数据（`state`），不画示意线。 */
export type ChartSeriesState = 'available' | 'missing' | 'stale' | 'closed' | 'disabled'

export type ChartSeriesBlock = Readonly<{
  schemaVersion: 1
  asOf: string
  series: readonly Readonly<{
    key: string
    state: ChartSeriesState
    reasonCode?: string
    /** 原主能力 id（market-watch / macro-research / event-trade / derivatives / funds-ledger / sentiment）。 */
    owner?: string
    sourceId?: string
    observedAt?: string
    resolution?: string
    /** 价格序列与这一版判断同源的价基（spot / perp、symbol、sourceId）；只对价格图序列出现。 */
    priceBasis?: Readonly<{ sourceId: string; symbol: string; kind: 'spot' | 'perp' }>
    flags?: Readonly<{ synthetic?: boolean; proxy?: boolean; estimated?: boolean }>
    /**
     * 算 24h 变化用的真实基线点（早于 `points` 窗口起点、离「最新点 − 24h」最近的一点）。
     * 只供读模型算变化，不是走势点、不进 sparkline；旧版冻结块可缺（缺时读模型退回用 `points` 自身覆盖判断）。
     */
    changeBaseline?: Readonly<{ at: string; value: number }>
    points: readonly Readonly<{ at: string; value: number }>[]
  }>[]
}>
