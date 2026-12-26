/**
 * 酉鸡进程内读口的返回形状与小工具（从 marketOpenReadPorts 抽出，行为不变）。
 */
import type {
  ChartSeriesBlock,
  IntradayAnomaly,
  IntradayReview,
  IntradayReviewOutput,
  InvalidationCheck,
  InvalidationEvent,
  ReadingFactSource,
  RecordRevision,
  VerdictStatus
} from '../contracts/verdictRecord'
import { marketOpenRecordIdOf, verdictStatusOf } from '../contracts/verdictRecord'

export type { MarketOpenSlotRun, MarketOpenSlotStatus } from './marketOpenReadPortsState'

export type Cursor = Readonly<{ scheduledFor: string; recordId: string; instrument: 'btc' | 'eth' }>

export type MarketOpenRecordRow = Readonly<{
  recordId: string
  version: number
  scheduledFor: string
  publishedAt: string
  manualRefresh: boolean
  instrument: 'btc' | 'eth'
  direction: 'bullish' | 'bearish' | 'range' | 'no-call'
  allocation: 'less' | 'normal' | 'more' | null
  status: VerdictStatus
  noCallReason: RecordRevision['instruments'][number]['horizons'][number]['noCallReason']
}>

export type MarketOpenIntradayReviewView = Readonly<{
  reviewId: string
  recordId: string
  version: number
  triggerKey: string
  assetScope: 'btc' | 'eth' | 'market'
  analysisRunId: string | null
  status: IntradayReview['status']
  failureCode?: string
  output?: IntradayReviewOutput
  dataCutoff?: string
  triggeredAt: string
  createdAt: string
  completedAt?: string
  anomalies: readonly IntradayAnomaly[]
}>

/** 引用出处解析结果（`readingRefs` → 冻结读数名 / 来源 / 数据截至）；解析不到明确标缺，不编。 */
export type MarketOpenReadingSourceView =
  | Readonly<{
    state: 'resolved'
    ref: string
    factRef: string
    group: ReadingFactSource['group']
    metric: string
    subject: string
    owner?: string
    sourceId: string
    sourceLabel?: string
    observedAt?: string
  }>
  | Readonly<{ state: 'missing'; ref: string; reasonCode: 'reading-source-not-frozen' }>


const INSTRUMENT_ORDER: Readonly<Record<'btc' | 'eth', number>> = Object.freeze({ btc: 0, eth: 1 })

export function slotDedupeDayOfInstant(instant: string): string {
  const ms = Date.parse(instant)
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : ''
}

export function encodeCursor(row: Pick<MarketOpenRecordRow, 'scheduledFor' | 'recordId' | 'instrument'>): string {
  return Buffer.from(JSON.stringify([row.scheduledFor, row.recordId, row.instrument]), 'utf8').toString('base64url')
}

export function decodeCursor(cursor: string): Cursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 3) return null
    const [scheduledFor, recordId, instrument] = parsed
    if (typeof scheduledFor !== 'string' || typeof recordId !== 'string') return null
    if (instrument !== 'btc' && instrument !== 'eth') return null
    return { scheduledFor, recordId, instrument }
  } catch {
    return null
  }
}

/** 往期行排序：scheduledFor 倒序 → recordId 倒序 → instrument（btc 先）。 */
export function compareRecords(left: Pick<MarketOpenRecordRow, 'scheduledFor' | 'recordId' | 'instrument'>, right: Pick<MarketOpenRecordRow, 'scheduledFor' | 'recordId' | 'instrument'>): number {
  const leftMs = Date.parse(left.scheduledFor)
  const rightMs = Date.parse(right.scheduledFor)
  if (leftMs !== rightMs) return rightMs - leftMs
  if (left.recordId !== right.recordId) return left.recordId < right.recordId ? 1 : -1
  return INSTRUMENT_ORDER[left.instrument] - INSTRUMENT_ORDER[right.instrument]
}

/** 从记录 id（`zodiac-rooster:open08:<UTC 日>`）推出该档计划时刻 UTC 00:00 的毫秒；认不出返回 undefined。 */
export function recordScheduledMsOf(recordId: string): number | undefined {
  const match = /^zodiac-rooster:open08:(\d{4}-\d{2}-\d{2})$/u.exec(recordId)
  if (match === null) return undefined
  // 08:00 是读者时区墙上时刻，跨时区换算不进记录 id；只用它的 UTC 日界比较先后（同日不同时区不互相顶）。
  const utcDayMs = Date.UTC(Number(match[1]!.slice(0, 4)), Number(match[1]!.slice(5, 7)) - 1, Number(match[1]!.slice(8, 10)))
  return Number.isFinite(utcDayMs) ? utcDayMs : undefined
}

export const horizon24hOf = (revision: RecordRevision, instrument: 'btc' | 'eth') =>
  revision.instruments.find((entry) => entry.instrument === instrument)
    ?.horizons.find((horizon) => horizon.horizon === '24h')
