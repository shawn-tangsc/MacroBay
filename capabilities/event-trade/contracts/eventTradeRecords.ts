/**
 * 事件交易 · 判断记录 / 到期核对 / 读模型契约（辰龙技术契约 §2.4 / §9.4 / §9.5）。
 *
 * 已发布的 revision 只冻结发布时事实；止损触发、到期价、核对结果各自 append-only，
 * 状态 / outcome / Brier 由读侧一处派生。
 */
import type { PriceBasis, PriceFailureReason } from '@capabilities/shared-contracts'
import type { EventTradeInstrument } from './assetConfig'
import type { TradeCondition } from './tradeCondition'

export type EventTradeSourceType = 'scheduled' | 'sudden'
export type EventTradeAction = 'buy' | 'sell'
export type EventTradeAllocation = 'less' | 'normal' | 'more'
export type EventTradeConfidence = 'high' | 'medium' | 'low'
export type EventTradeInstrumentKind = 'crypto-spot' | 'crypto-perp' | 'us-equity'
export type ReviewOutcome = 'hit' | 'miss' | 'stopped' | 'unreviewed'

export type MarketImplied =
  | Readonly<{ state: 'available'; kind: 'outcome-probability'; source: 'polymarket'; market: string; outcome: string; probability?: number; sampledAt: string; url?: string }>
  | Readonly<{ state: 'available'; kind: 'consensus-value'; source: 'polymarket'; market: string; consensusValue?: number; unit?: string; buckets?: readonly Readonly<{ label: string; probability?: number }>[]; sampledAt: string; url?: string }>
  | Readonly<{ state: 'none' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type EventTradeRevision = Readonly<{
  recordId: string
  version: number
  eventKey: string
  eventName: string
  eventSourceType: EventTradeSourceType
  instrument: EventTradeInstrument
  instrumentKind: EventTradeInstrumentKind
  action: EventTradeAction
  allocation: EventTradeAllocation
  horizon: '60m'
  stop: readonly TradeCondition[]
  directionProbability: number
  directionProbabilityBasis: string
  confidence: EventTradeConfidence
  confidenceBasis: string
  basis: string
  evidenceRefIds: readonly string[]
  why: string
  priceBasis: PriceBasis
  entry: Readonly<{ price: number; at: string; observedAt: string; resolution: '5m' }>
  expiryDueAt: string
  publishedAt: string
  dataCutoff: string
  runId: string
  snapshot: Readonly<{ id: string; sha256: string }>
  planWorkVersion?: number
  matchedBranch?: string
  marketImplied: MarketImplied
}>

export type EventTradeReviewRecord = Readonly<{
  recordId: string
  version: number
  attempt: number
  exitPrice?: number
  exitObservedAt?: string
  returnPercent?: number
  outcome: ReviewOutcome
  missingReason?: string
  computedAt: string
}>

export type CurrentEventTradeItem = Readonly<{
  recordId: string
  version: number
  eventName: string
  eventSourceType: EventTradeSourceType
  action: EventTradeAction
  instrument: EventTradeInstrument
  instrumentKind: EventTradeInstrumentKind
  directionProbability: number
  confidence: EventTradeConfidence
  allocation: EventTradeAllocation
  stop: readonly TradeCondition[]
  priceBasis: PriceBasis
  entry: EventTradeRevision['entry']
  publishedAt: string
  expiresAt: string
}>

export type CurrentEventTradesView =
  | Readonly<{ state: 'available'; asOf: string; items: readonly CurrentEventTradeItem[] }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type HomeEventTradeConclusionCard =
  | Readonly<{ state: 'available'; asOf: string; totalCount: number; items: readonly CurrentEventTradeItem[] }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type EventTradeRecordRow = Readonly<{
  recordId: string
  version: number
  eventName: string
  action: EventTradeAction
  instrument: EventTradeInstrument
  entryPrice: number
  exitPrice?: number
  returnPercent?: number
  outcome: ReviewOutcome
  brier?: number
  closedAt: string
}>

export type EventTradeRecordsView =
  | Readonly<{ state: 'available'; records: readonly EventTradeRecordRow[]; counts: Readonly<Record<ReviewOutcome, number>> }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type EventTradeDetailView =
  | Readonly<{ state: 'available'; phase: 'open' | 'closed'; revision: EventTradeRevision; review?: EventTradeReviewRecord; brier?: number }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/** 「判断要做、执行不了」原因闭集（技术契约 §10.2）。 */
export const EXECUTION_BLOCK_REASONS = Object.freeze([
  'price-missing',
  'session-closed',
  'session-unknown',
  'window-crosses-close',
  'instrument-out-of-pool',
  'invalid-call-shape',
  'store-write-failed'
] as const)
export type ExecutionBlockReason = (typeof EXECUTION_BLOCK_REASONS)[number]

export type EventTradeExecutionBlockPlannedCall = Readonly<{
  action: EventTradeAction
  allocation: EventTradeAllocation
  horizon: '60m'
  stop: readonly TradeCondition[]
  directionProbability: number
  directionProbabilityBasis: string
  confidence: EventTradeConfidence
  confidenceBasis: string
  basis: string
  evidenceRefIds: readonly string[]
}>

/**
 * 一行 = 一条「判断要做、执行不了」的标的级记录（append-only，永久保留）。
 * 不写 event_trade_revisions / event_trade_reviews：不记纸面、不进命中率、不推送。
 */
export type EventTradeExecutionBlock = Readonly<{
  blockId: string
  eventKey: string
  recordId: string
  instrument: EventTradeInstrument
  phase: 'conclusion' | 'wait-trigger'
  attemptKey: string
  plannedVersion: number
  verdict: 'act'
  judgedAt: string
  publishedAt: string
  dataCutoff: string
  runId: string
  snapshot: Readonly<{ id: string; sha256: string }>
  plannedCall: EventTradeExecutionBlockPlannedCall
  reasons: readonly ExecutionBlockReason[]
  priceReason?: PriceFailureReason
  createdAt: string
}>

export type EventTradeExecutionBlocksView =
  | Readonly<{ state: 'available'; asOf: string; blocks: readonly EventTradeExecutionBlock[] }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
