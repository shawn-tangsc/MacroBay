/**
 * 事件交易 · 申猴交接接收契约（交接设计定稿 §3 / 辰龙 §4.2 D1–D5，2026-12-24）。
 *
 * 交接记录字段与 `intelligence` 公开读口契约同形（判别联合）：`event` 带 confirmation /
 * confirmedAt / magnitude / sensitivity / type / handoffDecision；`lead` 不带这些，只带
 * sourceKind / sourceRef / reason。辰龙经 `ports.readPorts.get('intelligence')` 调两个方法
 * `queryMonkeyHandoffEvents` / `queryMonkeyHandoffLeads`（各返回 `{ items, nextCursor? }`），
 * **不 import 申猴内部模块、不读申猴内部表、不读原始新闻**。
 * 这里保留结构化类型，避免与申猴线在途文件形成「一边提交、一边缺导出」的断裂；申猴契约落库后可改为从
 * `@capabilities/intelligence/browser` 取同形类型（本文件其余形状不变）。
 */
import type { EventTradeInstrument } from './assetConfig'

export type MonkeyHandoffKind = 'event' | 'lead'
export type MonkeyHandoffSourceKind = 'news' | 'hot-topic' | 'x-post'
export type MonkeyHandoffType = 'personnel' | 'corporate-action' | 'policy' | 'geopolitical' | 'other'
export type MonkeyHandoffConfirmation = 'official' | 'multi-source' | 'rumor'
export type MonkeyHandoffDecision = 'handoff' | 'pending' | 'not-handoff'
export type MonkeyHandoffReasonCode = 'not-breaking' | 'low-impact' | 'stale' | 'duplicate' | 'missing-evidence'
export type MonkeyHandoffTier = 'high' | 'medium' | 'low'
export type MonkeyHandoffInstrument = Readonly<{ symbol: string; kind: 'crypto' | 'equity' }>

/** durable 平台事件 topic（架构裁定：只作触发信号，内容从读口取）。 */
export const MONKEY_HANDOFF_EVENT_TOPIC = 'intelligence.monkey.handoff' as const

type HandoffBase = Readonly<{
  handoffId: string
  eventKey: string
  title: string
  subject?: string
  firstSeenAt: string
  dataCutoff: string
  affectedInstruments: readonly MonkeyHandoffInstrument[]
  revision: number
  createdAt: string
  updatedAt: string
}>

export type EventHandoffRecord = Readonly<HandoffBase & {
  handoffKind: 'event'
  messageId: string
  type: MonkeyHandoffType
  confirmation: MonkeyHandoffConfirmation
  confirmedAt: string | null
  magnitude: MonkeyHandoffTier
  sensitivity: MonkeyHandoffTier
  sources: readonly Readonly<{ name: string; url?: string; sourceId?: string; publishedAt?: string }>[]
  gaps: readonly string[]
  fact?: string
  interpretationSummary?: string
  handoffDecision: MonkeyHandoffDecision
  reasonCode?: MonkeyHandoffReasonCode
}>

export type LeadHandoffRecord = Readonly<HandoffBase & {
  handoffKind: 'lead'
  messageId?: string
  sourceKind: MonkeyHandoffSourceKind
  sourceRef: Readonly<Record<string, unknown>>
  reason: string
  fact?: string
  gaps?: readonly string[]
}>

export type MonkeyHandoffRecord = EventHandoffRecord | LeadHandoffRecord

export type MonkeyHandoffReadInput = Readonly<{
  updatedSince?: string
  cursor?: Readonly<{ updatedAt: string; eventKey: string }>
  limit?: number
  asOf?: string
}>

export type MonkeyHandoffReadPage = Readonly<{
  items: readonly MonkeyHandoffRecord[]
  nextCursor?: Readonly<{ updatedAt: string; eventKey: string }>
}>

/** 申猴公开读口：两个方法不合并（event 仅 handoff，lead 仅 lead）。 */
export type MonkeyHandoffReadPort = Readonly<{
  queryMonkeyHandoffEvents?: (input?: MonkeyHandoffReadInput) => Promise<MonkeyHandoffReadPage>
  queryMonkeyHandoffLeads?: (input?: MonkeyHandoffReadInput) => Promise<MonkeyHandoffReadPage>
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
  kind: MonkeyHandoffKind
  status: EventWorkStatus
  title: string
  sourceKind?: MonkeyHandoffSourceKind
  sourceRef?: Readonly<Record<string, unknown>>
  type?: MonkeyHandoffType
  /** lead 不带 confirmation：null 表示线索（未确认），不是 rumor。 */
  confirmation: MonkeyHandoffConfirmation | null
  confirmedAt: string | null
  magnitude?: MonkeyHandoffTier
  sensitivity?: MonkeyHandoffTier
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
  eventType: MonkeyHandoffType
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
