/**
 * 酉鸡 · 产品读模型：主进程读口形状与公共小工具。
 */
import type { RecordRevision } from '@capabilities/market-open'
import type { RoosterChartPoint } from '../shared/rooster/roosterAnalysis'
import type { ConditionLevelsForSentence, ConditionSentenceLanguage } from '@capabilities/market-open'

export type Direction = 'bullish' | 'bearish' | 'range' | 'no-call'
export type Allocation = 'less' | 'normal' | 'more'
export type Instrument = 'btc' | 'eth'

export type InvalidationEventShape = Readonly<{
  recordId: string
  version: number
  instrument: Instrument
  horizon: '24h'
  conditionIndex: number
  triggeredAt: string
  confirmation: string
  closeAt?: string
  observedAt: string
  observedValue: number
  sourceId: string
  readable?: Readonly<{
    'zh-CN': Readonly<{ condition: string; observed: string }>
    'en-US': Readonly<{ condition: string; observed: string }>
  }>
}>

export type InvalidationCheckShape = Readonly<{
  recordId: string
  version: number
  instrument: Instrument
  horizon: '24h'
  conditionIndex: number
  state: 'met' | 'not-met' | 'undetermined'
  reasonCode?: string
  observedAt?: string
  checkedAt: string
}>

export type IntradayReviewShape = Readonly<{
  reviewId: string
  recordId: string
  version: number
  triggerKey: string
  assetScope: Instrument | 'market'
  analysisRunId: string | null
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  failureCode?: string
  output?: Readonly<{
    schemaVersion: 1
    happened: Readonly<{ text: string; readingRefs: readonly string[] }>
    implication: Readonly<{ text: string; readingRefs: readonly string[] }>
    standing: readonly Readonly<{ instrument: Instrument; value: 'holds' | 'not-holds' | 'unclear' }>[]
    watchNext: Readonly<{ text: string }>
  }>
  dataCutoff?: string
  createdAt: string
  completedAt?: string
}>

export type AnomalyShape = Readonly<{
  anomalyId: string
  ruleId: string
  ruleVersion: string
  asset: Instrument | 'market'
  triggerKey: string
  closeAt?: string
  observedAt?: string
  observedValue?: number
  threshold?: string
  facts?: Readonly<Record<string, unknown>>
}>

export type IntradayReviewViewShape = IntradayReviewShape & Readonly<{
  triggeredAt: string
  anomalies: readonly AnomalyShape[]
}>

export type ReadingsBlockShape = Readonly<{
  asOf: string
  domains: readonly Readonly<{
    domain: string
    state: 'available' | 'missing' | 'unavailable' | 'empty' | 'closed' | 'disabled'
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
      factRef?: string
    }>[]
  }>[]
  facts?: readonly Readonly<{
    factRef: string
    group: string
    metric: string
    subject: string
    owner?: string
    sourceId: string
    sourceLabel?: string
    observedAt?: string
  }>[]
}>

export type ChartSeriesShape = Readonly<{
  key: string
  state: 'available' | 'missing' | 'stale' | 'closed' | 'disabled'
  reasonCode?: string
  owner?: string
  sourceId?: string
  observedAt?: string
  resolution?: string
  priceBasis?: Readonly<{ sourceId: string; symbol: string; kind: 'spot' | 'perp' }>
  flags?: Readonly<{ synthetic?: boolean; proxy?: boolean; estimated?: boolean }>
  changeBaseline?: Readonly<{ at: string; value: number }>
  points: readonly Readonly<{ at: string; value: number }>[]
}>

export type ChartBlockShape = Readonly<{ asOf: string; series: readonly ChartSeriesShape[] }>

export type RecordRowShape = Readonly<{
  recordId: string
  version: number
  scheduledFor: string
  publishedAt: string
  manualRefresh: boolean
  instrument: Instrument
  direction: Direction
  allocation: Allocation | null
  status: 'pending-review' | 'invalidated' | 'expired'
}>

export type SlotShape = Readonly<{
  scheduledFor: string
  state: 'not-due' | 'running' | 'retrying' | 'published' | 'failed' | 'missed'
  recordId?: string
  latestVersion?: number
  failureCode?: string
  retry?: Readonly<{ attempt: number; nextAt?: string }>
}>

export type MarketOpenReadPortShape = Readonly<{
  queryMarketOpenRecord?: (input: Readonly<{ recordId: string }>) => Promise<
    | { state: 'available'; record: Readonly<{ recordId: string; scheduledFor: string; latestPublishedVersion: number; versions: readonly Readonly<{ version: number; publishedAt: string; manualRefresh: boolean }>[] }> }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenRevision?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; revision: RecordRevision; invalidations: readonly InvalidationEventShape[]; invalidationChecks: readonly InvalidationCheckShape[]; intradayReviews: readonly IntradayReviewShape[] }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenPreviousRevision?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; revision: RecordRevision }
    | { state: 'none' }
    | { state: 'unreadable'; reasonCode: string }
  >
  listMarketOpenRecords?: (input: Readonly<{ instrument?: Instrument; direction?: Direction; status?: 'pending-review' | 'invalidated' | 'expired'; cursor?: string; limit?: number }>) => Promise<
    | { state: 'available'; rows: readonly RecordRowShape[]; nextCursor?: string }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenIntradayReviews?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; count: number; anomalies: readonly AnomalyShape[]; reviews: readonly IntradayReviewViewShape[]; checked?: boolean; lastCheckedAt?: string | null; checkedAt?: string | null; uncheckedCategories?: readonly string[] }
    | { state: 'unreadable'; reasonCode: string }
  >
  /** 手动刷新运行态（可选读口；未提供时读模型只按每日槽位判断 generating）。 */
  queryMarketOpenManualRefreshStatus?: (input: Readonly<{ recordId: string }>) => Promise<
    | { state: 'available'; status: 'running' | 'failed' | 'none'; failureCode?: string }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenReadings?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; readings: ReadingsBlockShape }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenChartSeries?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; charts: ChartBlockShape }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenSlotStatus?: (input: Readonly<{ from: string; to: string }>) => Promise<
    | readonly SlotShape[]
    | { state: 'available'; slots: readonly SlotShape[] }
    | { state: 'unreadable'; reasonCode: string }
  >
}>

export type RoosterReadDeps = Readonly<{
  readPorts: Readonly<{ get: <T>(capabilityId: string) => T | undefined }>
  timeZone: string
  getLanguage: () => Promise<ConditionSentenceLanguage>
  now: () => string
}>

export const TAPE_LABEL: Readonly<Record<string, Readonly<Record<ConditionSentenceLanguage, string>>>> = {
  btc: { 'zh-CN': 'BTC', 'en-US': 'BTC' },
  eth: { 'zh-CN': 'ETH', 'en-US': 'ETH' },
  sol: { 'zh-CN': 'SOL', 'en-US': 'SOL' },
  dxy: { 'zh-CN': '美元指数', 'en-US': 'US dollar index' },
  ust10: { 'zh-CN': '10 年期美债', 'en-US': '10-year UST' },
  gold: { 'zh-CN': '黄金', 'en-US': 'Gold' },
  ndx: { 'zh-CN': '纳指', 'en-US': 'Nasdaq' },
  total: { 'zh-CN': '加密总市值', 'en-US': 'Crypto total cap' },
  dom: { 'zh-CN': 'BTC 市占率', 'en-US': 'BTC dominance' }
}

export function localDayKey(instant: string, timeZone: string): string {
  const parsed = Date.parse(instant)
  if (!Number.isFinite(parsed)) return instant
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(parsed))
  } catch {
    return instant.slice(0, 10)
  }
}

export function formatNumber(value: number, language: ConditionSentenceLanguage, digits = 2): string {
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

export function toPoints(points: readonly Readonly<{ at: string; value: number }>[]): readonly RoosterChartPoint[] {
  return points.filter((point) => typeof point.at === 'string' && Number.isFinite(point.value))
}

export function mapState(state: ChartSeriesShape['state'] | ReadingsBlockShape['domains'][number]['state']): 'available' | 'missing' | 'empty' | 'closed' | 'disabled' {
  if (state === 'available') return 'available'
  if (state === 'empty') return 'empty'
  if (state === 'closed') return 'closed'
  if (state === 'disabled') return 'disabled'
  return 'missing'
}

export function noCallCodeOf(reason: unknown): 'price-unavailable' | 'price-history-unavailable' | 'sigma-unavailable' | null {
  if (reason === null || typeof reason !== 'object') return null
  const by = (reason as { by?: unknown }).by
  if (by !== 'code') return null
  const codes = (reason as { codes?: unknown }).codes
  if (!Array.isArray(codes)) return null
  const first = codes[0]
  return first === 'price-unavailable' || first === 'price-history-unavailable' || first === 'sigma-unavailable' ? first : null
}

export function modelNoCallText(reason: unknown): string | null {
  if (reason === null || typeof reason !== 'object') return null
  const value = reason as { by?: unknown; text?: unknown }
  return value.by === 'model' && typeof value.text === 'string' ? value.text : null
}

export function levelsOf(instrument: RecordRevision['instruments'][number]): ConditionLevelsForSentence {
  const above = instrument.keyLevels.above
  const below = instrument.keyLevels.below
  return {
    above: above === null ? null : { price: above.price },
    below: below === null ? null : { price: below.price },
    startPrice: instrument.startPrice
  }
}
