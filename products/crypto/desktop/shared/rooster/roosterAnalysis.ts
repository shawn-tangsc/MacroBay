/**
 * 酉鸡 · 完整分析 / 往期定调 —— 产品读模型契约（渲染层与主进程共用）。
 *
 * 这一层只做「页面要什么形状」，不重算原主事实：
 * - 主进程从 market-open / retrospect 读口合并后按本形状交给渲染层；
 * - 渲染层不直接读库、不 import 原主内部实现；
 * - 时间一律 UTC ISO；缺失用 `state` 分开，不补 0、不拿旧值顶。
 */

export const ROOSTER_ANALYSIS_IPC_METHODS = Object.freeze({
  today: 'roosterAnalysis.today.query',
  revision: 'roosterAnalysis.revision.query',
  records: 'roosterAnalysis.records.query',
  refresh: 'roosterAnalysis.refresh.request'
} as const)

export type RoosterDirection = 'bullish' | 'bearish' | 'range' | 'no-call'
export type RoosterAllocation = 'less' | 'normal' | 'more'
export type RoosterHorizon = '24h' | '7d' | '30d'
export type RoosterInstrument = 'btc' | 'eth'
export type RoosterConfidence = 'high' | 'medium' | 'low'
export type RoosterVerdictStatus = 'pending-review' | 'invalidated' | 'expired'
export type RoosterDataState = 'available' | 'missing' | 'empty' | 'closed' | 'disabled'

export type RoosterTodayView =
  | Readonly<{ state: 'not-yet'; scheduledFor: string }>
  | Readonly<{ state: 'running'; scheduledFor: string; attempt?: number }>
  | Readonly<{ state: 'retrying'; scheduledFor: string; attempt: number; nextAt?: string }>
  | Readonly<{ state: 'failed'; scheduledFor: string; failureCode: string; retryAttempts?: number }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
  | Readonly<{ state: 'published'; recordId: string; latestVersion: number; generating: boolean; manualFailureCode?: string }>

export type RoosterLevelView = Readonly<{ price: number; basis: string; observedAt: string }>

export type RoosterInvalidationView = Readonly<{
  sentence: string
  checkState?: 'pending' | 'undetermined' | 'met' | 'not-met'
  checkReasonCode?: string
}>

export type RoosterTriggeredView = Readonly<{
  triggeredAt: string
  sentence: string
  observedValue: number | null
  observedAt: string | null
  observedKind: 'price' | 'reading'
  observedText: string | null
}>

export type RoosterCompareSideView = Readonly<{
  direction24h: RoosterDirection
  allocation24h: RoosterAllocation | null
  upper: number | null
  lower: number | null
  why: string
}>

export type RoosterCompareView =
  | Readonly<{ kind: 'first' }>
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'flip'; text: string; previousDirection: RoosterDirection; currentDirection: RoosterDirection }>
  | Readonly<{ kind: 'hold'; text: string; allocationChanged: boolean }>

export type RoosterCallView = Readonly<{
  instrument: RoosterInstrument
  symbol: string
  priceBasis: Readonly<{ kind: 'spot' | 'perp'; quoteCurrency: string }>
  startPrice: number | null
  direction24h: RoosterDirection
  allocation24h: RoosterAllocation | null
  noCallReason24h: string | null
  noCallReason24hCode: 'price-unavailable' | 'price-history-unavailable' | 'sigma-unavailable' | null
  direction7d: RoosterDirection
  direction30d: RoosterDirection
  confidence: RoosterConfidence | null
  confidenceReasonCodes: readonly string[]
  confidenceMissingDomains?: number
  confidenceSupportDomains?: number
  confidenceOpposeDomains?: number
  keyLevels: Readonly<{ above: RoosterLevelView | null; below: RoosterLevelView | null }>
  invalidation: readonly RoosterInvalidationView[]
  status: RoosterVerdictStatus
  statusDetail: RoosterTriggeredView | null
  why: string
  watchpoints: readonly Readonly<{ horizon: RoosterHorizon; text: string; windowEnd: string }>[]
  counterEvidence: Readonly<{ text: string; sources: readonly string[] }> | null
  weighBack: string | null
  flipConditions: readonly Readonly<{ text: string; toDirection: RoosterDirection; sources: readonly string[] }>[]
  changeSinceLast: RoosterCompareView
  comparison: Readonly<{ previous: RoosterCompareSideView; current: RoosterCompareSideView }> | null
  expiresAt: Readonly<Record<RoosterHorizon, string>>
}>

export type RoosterMainlineView = Readonly<{
  state: 'available' | 'unavailable'
  links: readonly Readonly<{ text: string; sources: readonly string[]; domain: string | null }>[]
  dominantDriver: Readonly<{ text: string; sources: readonly string[] }> | null
  impacts: readonly Readonly<{ instrument: RoosterInstrument; text: string }>[]
  reasonCode?: string
}>

export type RoosterReadingItemView = Readonly<{
  key: string
  label: string
  value: string
  observedAt: string | null
  sourceLabel: string | null
  state: RoosterDataState
  reasonCode?: string
}>

export type RoosterReadingDomainView = Readonly<{
  domain: string
  label: string
  state: RoosterDataState
  items: readonly RoosterReadingItemView[]
  reasonCode?: string
  reasonText?: string
}>

export type RoosterEvidenceCardView = Readonly<{
  key: 'rates' | 'usd' | 'gold' | 'ndx' | 'derivatives' | 'funds' | 'sentiment' | 'other'
  label: string
  state: RoosterDataState
  reasonText?: string
  items: readonly RoosterReadingItemView[]
}>

export type RoosterReadingsView =
  | Readonly<{ state: 'available'; asOf: string | null; domains: readonly RoosterReadingDomainView[]; cards: readonly RoosterEvidenceCardView[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type RoosterChartPoint = Readonly<{ at: string; value: number }>
export type RoosterSeriesFlagsView = Readonly<{ synthetic?: boolean; proxy?: boolean; estimated?: boolean }>

export type RoosterTapeTileView = Readonly<{
  key: string
  label: string
  valueText: string
  changeText: string | null
  tone: 'up' | 'down' | 'neutral'
  state: RoosterDataState
  points: readonly RoosterChartPoint[]
  flags?: RoosterSeriesFlagsView
  tag?: string | null
  tagTitle?: string | null
  reasonCode?: string
  reasonText?: string
}>

export type RoosterTapeView =
  | Readonly<{ state: 'available'; asOf: string | null; sourceLabel: string | null; tiles: readonly RoosterTapeTileView[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type RoosterMeetingStepStatus = 'snapshot' | 'runStart' | 'published' | 'notRecorded'

export type RoosterMeetingStepView = Readonly<{
  at: string | null
  label: string
  detail: string
  status: RoosterMeetingStepStatus
}>

export type RoosterMeetingView =
  | Readonly<{ state: 'available'; steps: readonly RoosterMeetingStepView[] }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string; reasonText?: string }>

export type RoosterPriceSeriesView = Readonly<{
  state: RoosterDataState
  points: readonly RoosterChartPoint[]
  sourceLabel: string | null
  reasonCode?: string
}>

export type RoosterPriceChartView = Readonly<{
  instrument: RoosterInstrument
  symbol: string
  levels: Readonly<Record<'24h' | '7d', Readonly<{
    upper: RoosterLevelView | null
    lower: RoosterLevelView | null
  }>>>
  startPrice: number | null
  ranges: Readonly<Record<'24h' | '7d', RoosterPriceSeriesView>>
}>

export type RoosterDomainSeriesView = Readonly<{
  key: string
  label: string
  state: RoosterDataState
  points: readonly RoosterChartPoint[]
  valueText: string | null
  windowLabel: string | null
  flags?: RoosterSeriesFlagsView
  tag?: string | null
  tagTitle?: string | null
  reasonCode?: string
  reasonText?: string
}>

export type RoosterDomainChartView = Readonly<{
  domain: string
  label: string
  state: RoosterDataState
  series: readonly RoosterDomainSeriesView[]
  reasonCode?: string
  reasonText?: string
  sourceLabel: string | null
}>

export type RoosterChartsView =
  | Readonly<{ state: 'available'; asOf: string | null; price: readonly RoosterPriceChartView[]; domains: readonly RoosterDomainChartView[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type RoosterIntradayStandingView = Readonly<{ instrument: RoosterInstrument; verdict: 'holds' | 'not-holds' | 'unclear' }>

export type RoosterIntradayReviewView = Readonly<{
  reviewId: string
  triggeredAt: string
  anomalies: readonly string[]
  happened: string
  implication: string
  standing: readonly RoosterIntradayStandingView[]
  watchNext: string
  dataCutoff: string
  status: 'succeeded' | 'failed'
  failureCode?: string
}>

export type RoosterIntradayView =
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
  | Readonly<{ state: 'available'; checked: boolean; lastCheckedAt: string | null; uncheckedCategories: readonly string[]; reviews: readonly RoosterIntradayReviewView[] }>

export type RoosterReviewSummaryView =
  | Readonly<{ state: 'illustrative' }>
  | Readonly<{ state: 'available'; last30: RoosterReviewBucketView; allTime: RoosterReviewBucketView }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type RoosterReviewBucketView = Readonly<{
  checked: number
  hit: number
  miss: number
  invalidatedEarly: number
  notReviewed: number
  noCall: number
}>

export type RoosterMissingDataView = Readonly<{ label: string; state: Exclude<RoosterDataState, 'available'>; reasonCode?: string; reasonText?: string }>

export type RoosterRevisionView = Readonly<{
  recordId: string
  version: number
  latestVersion: number
  versions: readonly Readonly<{ version: number; publishedAt: string; manualRefresh: boolean }>[]
  scheduledFor: string
  publishedAt: string
  dataCutoff: string
  manualRefresh: boolean
  canRefresh: boolean
  generating: boolean
  snapshot: Readonly<{ id: string; sha256: string }>
  calls: readonly RoosterCallView[]
  mainline: RoosterMainlineView
  tape: RoosterTapeView
  meeting: RoosterMeetingView
  readings: RoosterReadingsView
  charts: RoosterChartsView
  intraday: RoosterIntradayView
  reviewSummary: RoosterReviewSummaryView
  missingData: readonly RoosterMissingDataView[]
  manualFailureCode?: string
  diff:
    | Readonly<{ fromVersion: number; toVersion: number; lines: readonly string[] }>
    | Readonly<{ unavailable: true; fromVersion: number; toVersion: number }>
    | null
}>

export type RoosterRevisionRequest = Readonly<{ recordId: string; version: number }>

export type RoosterRecordRowView = Readonly<{
  recordId: string
  version: number
  latestVersion: number
  scheduledFor: string
  publishedAt: string
  manualRefresh: boolean
  instrument: RoosterInstrument
  direction24h: RoosterDirection
  allocation24h: RoosterAllocation | null
  status: RoosterVerdictStatus | 'not-counted'
}>

export type RoosterRecordsQuery = Readonly<{
  instrument?: RoosterInstrument
  direction?: RoosterDirection
  status?: RoosterVerdictStatus
  cursor?: string
  limit?: number
}>

export type RoosterRecordsView =
  | Readonly<{ state: 'available'; rows: readonly RoosterRecordRowView[]; nextCursor: string | null }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type RoosterRefreshView =
  | Readonly<{ state: 'queued' }>
  | Readonly<{ state: 'not-allowed'; reasonCode: string }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
