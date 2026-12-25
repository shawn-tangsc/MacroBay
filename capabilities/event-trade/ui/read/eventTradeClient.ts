/**
 * 事件交易 · 渲染层读口 client（四个只读查询）。
 * 经平台 `invokeRegisteredMethod` 走 IPC；调用失败/答复形状不对一律回 unavailable，不当空态。
 */
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { EVENT_TRADE_PUBLIC_QUERY_METHODS } from '../../contracts/publicQueryMethods'
import type {
  CurrentEventTradesView,
  EventTradeDetailView,
  EventTradeExecutionBlocksView,
  EventTradeRecordsView,
  HomeEventTradeConclusionCard
} from '../../contracts/eventTradeRecords'
import type { EventTradePlanView } from '../../contracts/eventTradePlan'
import type { EventTradeExpiriesView } from '../../contracts/eventTradeExpiries'
import type { DxyHistoryView } from '../../contracts/dxyHistory'
import type { MonkeyHandoffQueuesView } from '../../contracts/monkeyHandoff'
import type { MacroReleaseQuery, MacroReleaseReadResult } from '@capabilities/event-watch/browser'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

const unavailable = Object.freeze({ state: 'unavailable' as const, reason: 'invoke-failed' })

function isObjectWithState(raw: unknown): raw is { state: string } {
  return raw !== null && typeof raw === 'object' && typeof (raw as { state?: unknown }).state === 'string'
}

export function createEventTradeClient(invoke: Invoke = invokeRegisteredMethod) {
  const call = async <T,>(method: string, payload: unknown, allowed: readonly string[], fallback: T): Promise<T> => {
    try {
      const raw = await invoke(method, payload)
      if (!isObjectWithState(raw) || !allowed.includes(raw.state)) return fallback
      return raw as T
    } catch {
      return fallback
    }
  }
  return {
    queryCurrentTrades(asOf: string): Promise<CurrentEventTradesView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryCurrentEventTrades,
        { asOf },
        ['available', 'empty', 'unavailable'],
        unavailable as CurrentEventTradesView
      )
    },
    queryRecords(): Promise<EventTradeRecordsView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeRecords,
        {},
        ['available', 'empty', 'unavailable'],
        unavailable as EventTradeRecordsView
      )
    },
    queryDetail(input: Readonly<{ recordId: string; version?: number; asOf?: string }>): Promise<EventTradeDetailView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeDetail,
        input,
        ['available', 'unavailable'],
        unavailable as EventTradeDetailView
      )
    },
    queryHomeConclusionCard(asOf: string): Promise<HomeEventTradeConclusionCard> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryHomeEventTradeConclusionCard,
        { asOf },
        ['available', 'empty', 'unavailable'],
        unavailable as HomeEventTradeConclusionCard
      )
    },
    queryDxyHistory(input: Readonly<{ asOf?: string; days?: number }> = {}): Promise<DxyHistoryView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryDxyHistory,
        input,
        ['available', 'empty', 'unavailable'],
        unavailable as DxyHistoryView
      )
    },
    queryMacroReleases(input: MacroReleaseQuery): Promise<MacroReleaseReadResult> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryMacroReleases,
        input,
        ['available', 'unavailable'],
        { state: 'unavailable', failureCode: 'query-unavailable' } as MacroReleaseReadResult
      )
    },
    /** 月度/季度期权到期日程：只读，读不到是 unavailable，不当空。 */
    queryExpiries(input: Readonly<{ from: string; to: string; asOf: string }>): Promise<EventTradeExpiriesView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeExpiries,
        input,
        ['available', 'unavailable'],
        { state: 'unavailable', reason: 'query-unavailable' } as EventTradeExpiriesView
      )
    },
    /** 申猴交接接收后的两类队列（确认事件 / 线索）：只读已落库事件工作，不主动读申猴。 */
    queryEventTradeQueues(input: Readonly<{ asOf?: string }> = {}): Promise<MonkeyHandoffQueuesView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeQueues,
        input,
        ['available', 'empty', 'unavailable'],
        unavailable as MonkeyHandoffQueuesView
      )
    },
    /** 按 eventKey 读最新预案（empty=确实没有，unavailable=读不到）。 */
    queryPlan(input: Readonly<{ eventKey: string; asOf?: string }>): Promise<EventTradePlanView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradePlan,
        input,
        ['available', 'empty', 'unavailable'],
        unavailable as EventTradePlanView
      )
    },
    /** 「判断要做、执行不了」记录（不是建议；读不到是 unavailable，不是空态）。 */
    queryExecutionBlocks(input: Readonly<{ eventKey?: string; recordId?: string; since?: string; limit?: number; asOf?: string }> = {}): Promise<EventTradeExecutionBlocksView> {
      return call(
        EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeExecutionBlocks,
        input,
        ['available', 'empty', 'unavailable'],
        unavailable as EventTradeExecutionBlocksView
      )
    }
  }
}

export const eventTradeClient = createEventTradeClient()
