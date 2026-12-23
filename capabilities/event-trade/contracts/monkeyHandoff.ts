/**
 * 事件交易 · 申猴交接接收契约（交接设计定稿 §3 / 辰龙 §4.2 D1–D5，2026-12-24）。
 *
 * 交接记录的类型唯一来源是 `@capabilities/intelligence/browser`（申猴公开契约，`74274d99e`）：
 * 辰龙经 `ports.readPorts.get('intelligence')` 调 `queryMonkeyHandoffEvents` /
 * `queryMonkeyHandoffLeads`（各返回 `{ items, nextCursor? }`），不读申猴内部表、不读原始新闻。
 * 两类交接判别联合：`event`（确认事件）与 `lead`（线索，不带 confirmation / handoffDecision）。
 * 本文件只定义辰龙接收后的「事件工作 + 两类队列」形状，并转出申猴交接类型。
 */
import type {
  EventHandoffRecord,
  LeadHandoffRecord,
  MonkeyHandoffReadPort as IntelligenceMonkeyHandoffReadPort
} from '@capabilities/intelligence/browser'
import type { EventTradeInstrument } from './assetConfig'

export type {
  EventHandoffRecord,
  LeadHandoffRecord,
  MonkeyHandoffConfirmation,
  MonkeyHandoffDecision,
  MonkeyHandoffInstrument,
  MonkeyHandoffKind,
  MonkeyHandoffReadInput,
  MonkeyHandoffReadPage,
  MonkeyHandoffRecord,
  MonkeyHandoffReasonCode,
  MonkeyHandoffSourceKind,
  MonkeyHandoffTier,
  MonkeyHandoffType
} from '@capabilities/intelligence/browser'
export { MONKEY_HANDOFF_EVENT_TOPIC } from '@capabilities/intelligence/browser'

/** 读口：真实 runtime 上取到的 intelligence 公开读口（两个方法都读，不合并）。 */
export type MonkeyHandoffReadPort = Readonly<{
  queryMonkeyHandoffEvents?: IntelligenceMonkeyHandoffReadPort['queryMonkeyHandoffEvents']
  queryMonkeyHandoffLeads?: IntelligenceMonkeyHandoffReadPort['queryMonkeyHandoffLeads']
}>

export type EventWorkStatus = 'lead-observed' | 'event-received' | 'triggered' | 'background'
export type EventWorkBlockedReason =
  | 'unconfirmed'
  | 'low-impact'
  | 'invalid-type'
  | 'no-eligible-instrument'

export type EventWorkRecord = Readonly<{
  eventKey: string
  handoffId: string
  kind: 'event' | 'lead'
  status: EventWorkStatus
  title: string
  sourceKind?: 'news' | 'hot-topic' | 'x-post'
  sourceRef?: Readonly<Record<string, unknown>>
  type?: 'personnel' | 'corporate-action' | 'policy' | 'geopolitical' | 'other'
  /** lead 不带 confirmation：null 表示线索（未确认），不是 rumor。 */
  confirmation: 'official' | 'multi-source' | 'rumor' | null
  confirmedAt: string | null
  magnitude?: 'high' | 'medium' | 'low'
  sensitivity?: 'high' | 'medium' | 'low'
  firstSeenAt: string
  dataCutoff: string
  updatedAt: string
  affectedSymbols: readonly string[]
  eligibleInstruments: readonly EventTradeInstrument[]
  outOfPool: readonly string[]
  blockedReason?: EventWorkBlockedReason
  triggeredAt?: string
  interpretationSummary?: string
  reason?: string
  fact?: string
  gaps?: readonly string[]
}>

export type EventTradeQueueItem = EventWorkRecord

export type EventTradeTriggerRequest = Readonly<{
  eventKey: string
  handoffId: string
  title: string
  eventType: 'personnel' | 'corporate-action' | 'policy' | 'geopolitical' | 'other'
  confirmedAt: string
  dataCutoff: string
  instruments: readonly EventTradeInstrument[]
}>

export type MonkeyHandoffQueuesView =
  | Readonly<{
    state: 'available'
    asOf: string
    eventQueue: readonly EventTradeQueueItem[]
    leadQueue: readonly EventTradeQueueItem[]
    triggerRequests: readonly EventTradeTriggerRequest[]
  }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
