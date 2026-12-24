/**
 * 申猴 → 辰龙 交接契约（交接设计定稿 §3；架构裁定 2026-12-24）。
 *
 * 两类交接是**判别联合**：
 * - `event`：确认事件（新闻），带 confirmation / confirmedAt / magnitude / sensitivity / type / handoffDecision；
 *   只有 `handoffDecision='handoff'` 才可被辰龙触发判断。
 * - `lead`：线索（热点 / 博主帖 / 未确认新闻），只有「可能影响价格交易」才产生记录；
 *   **不带** confirmation / handoffDecision / magnitude / sensitivity / type，不叫「已确认事件」。
 *
 * 身份：`handoffId` 是稳定键本体，`eventKey = monkey:${handoffId}` 是唯一对外键。
 * 读口两个方法分开：`queryMonkeyHandoffEvents`（仅 event + handoff）与 `queryMonkeyHandoffLeads`
 * （仅 lead；用户 2026-12-25 纠正：辰龙只收舆情（新闻）lead，hot-topic / x-post lead 不从这里返回）。
 */

export type MonkeyHandoffKind = 'event' | 'lead'
export type MonkeyHandoffSourceKind = 'news' | 'hot-topic' | 'x-post'
export type MonkeyHandoffType = 'personnel' | 'corporate-action' | 'policy' | 'geopolitical' | 'other'
export type MonkeyHandoffConfirmation = 'official' | 'multi-source' | 'rumor'
export type MonkeyHandoffDecision = 'handoff' | 'pending' | 'not-handoff'
export type MonkeyHandoffReasonCode = 'not-breaking' | 'low-impact' | 'stale' | 'duplicate' | 'missing-evidence'
export type MonkeyHandoffTier = 'high' | 'medium' | 'low'

export type MonkeyHandoffInstrument = Readonly<{ symbol: string; kind: 'crypto' | 'equity' }>

const INSTRUMENT_POOL_SPECS = [
  ['BTC', 'crypto'], ['ETH', 'crypto'],
  ['AAPL', 'equity'], ['MSFT', 'equity'], ['NVDA', 'equity'], ['GOOGL', 'equity'],
  ['AMZN', 'equity'], ['META', 'equity'], ['TSLA', 'equity'], ['AVGO', 'equity'],
  ['QQQ', 'equity'], ['SPY', 'equity']
] as const

/** 目标标的池（唯一来源；模型选，代码校验，池外只写 `gaps`）。 */
export const MONKEY_HANDOFF_INSTRUMENT_POOL: readonly MonkeyHandoffInstrument[] = Object.freeze(
  INSTRUMENT_POOL_SPECS.map(([symbol, kind]) => Object.freeze({ symbol, kind }))
)

export const MONKEY_HANDOFF_TYPES: readonly MonkeyHandoffType[] = Object.freeze([
  'personnel', 'corporate-action', 'policy', 'geopolitical', 'other'
])
export const MONKEY_HANDOFF_SOURCE_KINDS: readonly MonkeyHandoffSourceKind[] = Object.freeze(['news', 'hot-topic', 'x-post'])
export const MONKEY_HANDOFF_CONFIRMATIONS: readonly MonkeyHandoffConfirmation[] = Object.freeze(['official', 'multi-source', 'rumor'])
export const MONKEY_HANDOFF_DECISIONS: readonly MonkeyHandoffDecision[] = Object.freeze(['handoff', 'pending', 'not-handoff'])
export const MONKEY_HANDOFF_REASON_CODES: readonly MonkeyHandoffReasonCode[] = Object.freeze([
  'not-breaking', 'low-impact', 'stale', 'duplicate', 'missing-evidence'
])

export type MonkeyHandoffSource = Readonly<{
  name: string
  url?: string
  sourceId?: string
  publishedAt?: string
}>

export type MonkeyHandoffDeliveries = Readonly<{
  reader: 'delivered' | 'not-delivered'
  yishe: 'delivered' | 'not-delivered'
  chenlong: 'handoff' | 'pending' | 'not-handoff' | 'lead' | 'not-delivered'
}>

type HandoffBase = Readonly<{
  handoffId: string
  handoffKind: MonkeyHandoffKind
  eventKey: string
  title: string
  subject?: string
  firstSeenAt: string
  dataCutoff: string
  affectedInstruments: readonly MonkeyHandoffInstrument[]
  revision: number
  createdAt: string
  updatedAt: string
  deliveries: MonkeyHandoffDeliveries
}>

export type EventHandoffRecord = Readonly<HandoffBase & {
  handoffKind: 'event'
  messageId: string
  type: MonkeyHandoffType
  confirmation: MonkeyHandoffConfirmation
  confirmedAt: string | null
  magnitude: MonkeyHandoffTier
  sensitivity: MonkeyHandoffTier
  sources: readonly MonkeyHandoffSource[]
  gaps: readonly string[]
  fact?: string
  interpretationSummary?: string
  handoffDecision: MonkeyHandoffDecision
  reasonCode?: MonkeyHandoffReasonCode
  /** 跨源同题（2026-12-24 晚定）：只允许引用丑牛 event-watch 的 releaseKey（经候选校验）；lead 不带。 */
  relatedReleaseKey?: string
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

/** 写入输入：店管字段（eventKey/revision/createdAt/updatedAt）由 store 生成；deliveries 可选默认。 */
export type EventHandoffWrite = Omit<EventHandoffRecord, 'eventKey' | 'revision' | 'createdAt' | 'updatedAt' | 'deliveries'>
  & Readonly<{ deliveries?: MonkeyHandoffDeliveries }>
export type LeadHandoffWrite = Omit<LeadHandoffRecord, 'eventKey' | 'revision' | 'createdAt' | 'updatedAt' | 'deliveries'>
  & Readonly<{ deliveries?: MonkeyHandoffDeliveries }>
export type MonkeyHandoffWriteRecord = EventHandoffWrite | LeadHandoffWrite

export type MonkeyHandoffCursor = Readonly<{ updatedAt: string; eventKey: string }>

export type MonkeyHandoffReadInput = Readonly<{
  updatedSince?: string
  cursor?: MonkeyHandoffCursor
  limit?: number
  asOf?: string
}>

export type MonkeyHandoffReadPage = Readonly<{
  items: readonly MonkeyHandoffRecord[]
  nextCursor?: MonkeyHandoffCursor
}>

/** 公开读口（辰龙经 ports.readPorts.get('intelligence') 取；两个方法不合并）。 */
export type MonkeyHandoffReadPort = Readonly<{
  queryMonkeyHandoffEvents: (input?: MonkeyHandoffReadInput) => Promise<MonkeyHandoffReadPage>
  queryMonkeyHandoffLeads: (input?: MonkeyHandoffReadInput) => Promise<MonkeyHandoffReadPage>
}>

export function monkeyHandoffEventKeyOf(handoffId: string): string {
  return `monkey:${handoffId}`
}

export function isMonkeyHandoffInPool(symbol: string, kind: 'crypto' | 'equity'): boolean {
  const upper = symbol.trim().toUpperCase()
  return MONKEY_HANDOFF_INSTRUMENT_POOL.some((entry) => entry.symbol === upper && entry.kind === kind)
}

export function defaultHandoffDeliveries(record: Pick<MonkeyHandoffWriteRecord, 'handoffKind'> & {
  handoffDecision?: MonkeyHandoffDecision
}): MonkeyHandoffDeliveries {
  return {
    reader: 'delivered',
    yishe: 'delivered',
    chenlong: record.handoffKind === 'lead'
      ? 'lead'
      : record.handoffDecision === 'handoff' || record.handoffDecision === 'pending' || record.handoffDecision === 'not-handoff'
        ? record.handoffDecision
        : 'not-delivered'
  }
}

/** durable message bus topic（架构裁定：内部事件，不推送用户；辰龙收到后调读口取完整记录）。 */
export const MONKEY_HANDOFF_EVENT_TOPIC = 'intelligence.monkey.handoff' as const
export const MONKEY_HANDOFF_EVENT_SCHEMA_VERSION = 1

/** 最小指针 payload；idempotencyKey = `${productId}:monkey.handoff:${eventKey}:r${revision}`。 */
export type MonkeyHandoffEventPayload = Readonly<{
  handoffId: string
  eventKey: string
  handoffKind: MonkeyHandoffKind
  handoffDecision?: MonkeyHandoffDecision
  revision: number
  updatedAt: string
}>
