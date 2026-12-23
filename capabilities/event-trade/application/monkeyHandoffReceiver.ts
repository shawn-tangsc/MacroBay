/**
 * 事件交易 · 申猴交接接收端（交接设计定稿 §3 / 辰龙 §4.2 D1–D5）。
 *
 * 只读 `intelligence` 公开读口（`queryMonkeyHandoffEvents` / `queryMonkeyHandoffLeads`），
 * 不读申猴内部表、不读原始新闻。两类交接严格分流：
 * - `event`（确认事件，仅 `handoffDecision='handoff'`）：走可交易门槛 + 受影响池内标的交集；
 *   合格 → 一次触发请求（同一 `eventKey` 幂等，后续更新不重复；线索升级为事件后只触发一次）；
 *   不合格 → 背景事件。`pending` / `not-handoff` 不进辰龙。
 * - `lead`（线索：未确认新闻 / 热点 / 博主帖，三种 `sourceKind` 都认）：只进线索队列、只观察；
 *   永不触发判断、不落判断记录、不记纸面、不进命中率；被确认升级为 `event` 才触发。
 */
import { usEquitySymbols } from '@capabilities/market-watch'

import type { EventTradeInstrument } from '../contracts/assetConfig'
import type {
  EventHandoffRecord,
  EventTradeQueueItem,
  EventTradeTriggerRequest,
  EventWorkBlockedReason,
  EventWorkRecord,
  LeadHandoffRecord,
  MonkeyHandoffQueuesView,
  MonkeyHandoffReadPort,
  MonkeyHandoffRecord
} from '../contracts/monkeyHandoff'
import type { EventTradeStore } from '../store/eventTradeStore'

let configuredPort: MonkeyHandoffReadPort | undefined
let configuredStore: EventTradeStore | undefined

export function configureMonkeyHandoffReadPort(port: MonkeyHandoffReadPort | undefined): void {
  configuredPort = port === undefined
    ? undefined
    : Object.freeze({
      ...(port.queryMonkeyHandoffEvents === undefined ? {} : { queryMonkeyHandoffEvents: port.queryMonkeyHandoffEvents }),
      ...(port.queryMonkeyHandoffLeads === undefined ? {} : { queryMonkeyHandoffLeads: port.queryMonkeyHandoffLeads })
    })
}

export function configureMonkeyHandoffStore(store: EventTradeStore | undefined): void {
  configuredStore = store
}

type PoolOf = Readonly<{
  eligible: readonly EventTradeInstrument[]
  outOfPool: readonly string[]
  affectedSymbols: readonly string[]
}>

/** 池内交集：币 btc / eth 与美股 10 只闭集；池外只记 outOfPool（不判断，不硬套）。 */
export function poolInstrumentsOf(record: Pick<EventHandoffRecord | LeadHandoffRecord, 'affectedInstruments'>): PoolOf {
  const eligible: EventTradeInstrument[] = []
  const outOfPool: string[] = []
  const affectedSymbols: string[] = []
  const seen = new Set<string>()
  for (const item of record.affectedInstruments) {
    const symbol = item.symbol.trim()
    if (symbol.length === 0) continue
    const poolKey = symbol.toLowerCase()
    if (seen.has(poolKey)) continue
    seen.add(poolKey)
    affectedSymbols.push(symbol)
    if (poolKey === 'btc' || poolKey === 'eth') {
      eligible.push(poolKey)
      continue
    }
    const upper = symbol.toUpperCase()
    if (item.kind === 'equity' && (usEquitySymbols as readonly string[]).includes(upper)) {
      eligible.push(upper as EventTradeInstrument)
    } else {
      outOfPool.push(symbol)
    }
  }
  return Object.freeze({ eligible: Object.freeze(eligible), outOfPool: Object.freeze(outOfPool), affectedSymbols: Object.freeze(affectedSymbols) })
}

const MAX_PAGES = 20

type ReadOutcome<T> = Readonly<{ state: 'ok'; items: readonly T[] }> | Readonly<{ state: 'unavailable'; reason: string }>

async function readAll(
  read: ((input?: Readonly<{ cursor?: { updatedAt: string; eventKey: string }; limit?: number }>) => Promise<{ items: readonly MonkeyHandoffRecord[]; nextCursor?: { updatedAt: string; eventKey: string } }>) | undefined,
  label: string
): Promise<ReadOutcome<MonkeyHandoffRecord>> {
  if (read === undefined) return { state: 'unavailable', reason: `${label}-not-wired` }
  const items: MonkeyHandoffRecord[] = []
  let cursor: { updatedAt: string; eventKey: string } | undefined
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await read(cursor === undefined ? {} : { cursor })
      items.push(...result.items)
      if (result.nextCursor === undefined) break
      cursor = result.nextCursor
    }
    return { state: 'ok', items: Object.freeze(items) }
  } catch {
    return { state: 'unavailable', reason: `${label}-read-failed` }
  }
}

function baseEventWork(record: EventHandoffRecord, now: string, status: EventWorkRecord['status'], pool: PoolOf): EventWorkRecord {
  return Object.freeze({
    eventKey: record.eventKey,
    handoffId: record.handoffId,
    kind: 'event',
    status,
    title: record.title,
    type: record.type,
    confirmation: record.confirmation,
    confirmedAt: record.confirmedAt,
    magnitude: record.magnitude,
    sensitivity: record.sensitivity,
    firstSeenAt: record.firstSeenAt,
    dataCutoff: record.dataCutoff,
    updatedAt: now,
    affectedSymbols: pool.affectedSymbols,
    eligibleInstruments: pool.eligible,
    outOfPool: pool.outOfPool,
    ...(record.interpretationSummary === undefined ? {} : { interpretationSummary: record.interpretationSummary }),
    ...(record.fact === undefined ? {} : { fact: record.fact }),
    gaps: record.gaps
  })
}

function baseLeadWork(record: LeadHandoffRecord, now: string, pool: PoolOf): EventWorkRecord {
  return Object.freeze({
    eventKey: record.eventKey,
    handoffId: record.handoffId,
    kind: 'lead',
    status: 'lead-observed',
    title: record.title,
    sourceKind: record.sourceKind,
    sourceRef: record.sourceRef,
    confirmation: null,
    confirmedAt: null,
    firstSeenAt: record.firstSeenAt,
    dataCutoff: record.dataCutoff,
    updatedAt: now,
    affectedSymbols: pool.affectedSymbols,
    eligibleInstruments: pool.eligible,
    outOfPool: pool.outOfPool,
    reason: record.reason,
    ...(record.fact === undefined ? {} : { fact: record.fact }),
    ...(record.gaps === undefined ? {} : { gaps: record.gaps })
  })
}

/** 可交易门槛里能由交接单确定性判定的一侧：确认、高影响、5 类 type、池内受影响标的。 */
function blockedReasonOf(record: EventHandoffRecord, eligible: readonly EventTradeInstrument[]): EventWorkBlockedReason | undefined {
  if (!((record.confirmation === 'official' || record.confirmation === 'multi-source') && record.confirmedAt !== null)) return 'unconfirmed'
  if (!(record.magnitude === 'high' || record.sensitivity === 'high')) return 'low-impact'
  const types: readonly string[] = ['personnel', 'corporate-action', 'policy', 'geopolitical', 'other']
  if (record.type === undefined || !types.includes(record.type)) return 'invalid-type'
  if (eligible.length === 0) return 'no-eligible-instrument'
  return undefined
}

/**
 * 每跳读一次申猴交接读口（两个方法分开读）→ 更新事件工作状态 → 返回两类队列与触发请求。
 * 同一 `eventKey` 幂等：已 triggered 的事件后续更新只更新快照字段、不再触发；lead 升 event 只触发一次。
 */
export async function receiveMonkeyHandoffs(input: Readonly<{ now?: string; asOf?: string }> = {}): Promise<MonkeyHandoffQueuesView> {
  const now = input.now ?? new Date().toISOString()
  const asOf = input.asOf ?? now
  if (configuredStore === undefined) return { state: 'unavailable', reason: 'not-wired' }
  if (configuredPort === undefined) return { state: 'unavailable', reason: 'not-wired' }
  if (configuredPort.queryMonkeyHandoffEvents === undefined && configuredPort.queryMonkeyHandoffLeads === undefined) {
    return { state: 'unavailable', reason: 'not-wired' }
  }

  const [events, leads] = await Promise.all([
    readAll(configuredPort.queryMonkeyHandoffEvents, 'events'),
    readAll(configuredPort.queryMonkeyHandoffLeads, 'leads')
  ])
  if (events.state === 'unavailable') return { state: 'unavailable', reason: events.reason }
  if (leads.state === 'unavailable') return { state: 'unavailable', reason: leads.reason }
  if (events.items.length === 0 && leads.items.length === 0) return { state: 'empty', asOf }

  const triggerRequests: EventTradeTriggerRequest[] = []
  const store = configuredStore

  // 线索：只观察；已有事件工作（含已触发）不降级、不覆盖。
  for (const record of leads.items.filter((item): item is LeadHandoffRecord => item.handoffKind === 'lead')) {
    const pool = poolInstrumentsOf(record)
    const existing = store.getEventWork(record.eventKey)
    if (existing !== undefined && (existing.kind === 'event' || existing.status === 'triggered')) continue
    store.upsertEventWork(baseLeadWork(record, now, pool))
  }

  // 确认事件：只接 handoff；pending / not-handoff 不进辰龙。
  for (const record of events.items.filter((item): item is EventHandoffRecord => item.handoffKind === 'event')) {
    if (record.handoffDecision !== 'handoff') continue
    const pool = poolInstrumentsOf(record)
    const existing = store.getEventWork(record.eventKey)

    if (existing !== undefined && existing.status === 'triggered') {
      const updated = Object.freeze({
        ...baseEventWork(record, now, 'triggered', pool),
        triggeredAt: existing.triggeredAt,
        eligibleInstruments: existing.eligibleInstruments
      })
      store.upsertEventWork(updated)
      continue
    }

    const blocked = blockedReasonOf(record, pool.eligible)
    if (blocked !== undefined) {
      store.upsertEventWork(Object.freeze({ ...baseEventWork(record, now, 'background', pool), blockedReason: blocked }))
      continue
    }

    const work = Object.freeze({ ...baseEventWork(record, now, 'triggered', pool), triggeredAt: now })
    store.upsertEventWork(work)
    triggerRequests.push(Object.freeze({
      eventKey: record.eventKey,
      handoffId: record.handoffId,
      title: record.title,
      eventType: record.type,
      confirmedAt: record.confirmedAt as string,
      dataCutoff: record.dataCutoff,
      instruments: pool.eligible
    }))
  }

  return queuesFromStore(store, asOf, triggerRequests)
}

function sortQueue(items: EventTradeQueueItem[], key: (item: EventTradeQueueItem) => string): readonly EventTradeQueueItem[] {
  return Object.freeze([...items].sort((left, right) => {
    const l = key(left)
    const r = key(right)
    if (l !== r) return l > r ? -1 : 1
    return left.eventKey.localeCompare(right.eventKey)
  }))
}

function queuesFromStore(store: EventTradeStore, asOf: string, triggerRequests: readonly EventTradeTriggerRequest[]): MonkeyHandoffQueuesView {
  const works = store.listEventWorks()
  if (works === undefined) return { state: 'unavailable', reason: 'store-unreadable' }
  const eventQueue = sortQueue(works.filter((work) => work.kind === 'event'), (item) => item.confirmedAt ?? item.updatedAt)
  const leadQueue = sortQueue(works.filter((work) => work.kind === 'lead'), (item) => item.updatedAt)
  if (eventQueue.length === 0 && leadQueue.length === 0) {
    return triggerRequests.length === 0
      ? { state: 'empty', asOf }
      : { state: 'available', asOf, eventQueue, leadQueue, triggerRequests }
  }
  return { state: 'available', asOf, eventQueue, leadQueue, triggerRequests }
}

/** 只读已落库的事件工作 → 两类队列（供工作台 / IPC 读；不主动读申猴写口）。 */
export function queryMonkeyHandoffQueues(input: Readonly<{ asOf?: string }> = {}): MonkeyHandoffQueuesView {
  const asOf = input.asOf ?? new Date().toISOString()
  if (configuredStore === undefined) return { state: 'unavailable', reason: 'not-wired' }
  return queuesFromStore(configuredStore, asOf, [])
}

/** 事件工作记录（测试与读口用）。 */
export function getEventWork(eventKey: string): EventWorkRecord | undefined {
  return configuredStore?.getEventWork(eventKey)
}
