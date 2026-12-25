/**
 * 事件交易 · IPC 注册：把四个读模型挂成产品路由可调的方法。
 * 读不到（store 未接线 / 读失败）回 unavailable，不画空态。
 */
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  queryCurrentEventTradesWithQuotes,
  queryEventTradeDetail,
  queryEventTradeRecords,
  queryHomeEventTradeConclusionCard
} from '../application/readModels'
import { queryDxyHistory } from '../application/dxyHistory'
import { queryMacroReleases } from '../application/macroReleases'
import { queryMonkeyHandoffQueues } from '../application/monkeyHandoffReceiver'
import { queryEventTradeExecutionBlocks } from '../application/executionBlocks'
import { queryEventTradePlan } from '../application/eventTradePlans'
import { queryEventTradeExpiries } from '../application/eventTradeExpiries'
import { isMacroReleaseQuery } from '@capabilities/event-watch/browser'
import { EVENT_TRADE_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'

type Payload = Readonly<Record<string, unknown>>

function payloadOf(raw: unknown): Payload | undefined {
  return raw !== null && typeof raw === 'object' ? (raw as Payload) : undefined
}

export function registerEventTradeIpc(productId: string, register: ProductIpcRegistrar): void {
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryCurrentEventTrades, async payload => {
    const input = payloadOf(payload)
    if (input === undefined || typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    return queryCurrentEventTradesWithQuotes({ asOf: input.asOf })
  })
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeRecords, () => queryEventTradeRecords())
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeDetail, payload => {
    const input = payloadOf(payload)
    if (input === undefined || typeof input.recordId !== 'string' || input.recordId.length === 0) {
      return { state: 'unavailable', reason: 'invalid-request' }
    }
    if (input.version !== undefined && (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 1)) {
      return { state: 'unavailable', reason: 'invalid-request' }
    }
    if (input.asOf !== undefined && typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    return queryEventTradeDetail({
      recordId: input.recordId,
      ...(input.version === undefined ? {} : { version: input.version }),
      ...(input.asOf === undefined ? {} : { asOf: input.asOf })
    })
  })
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryHomeEventTradeConclusionCard, payload => {
    const input = payloadOf(payload)
    if (input === undefined || typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    return queryHomeEventTradeConclusionCard({ asOf: input.asOf })
  })
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryDxyHistory, payload => {
    const input = payloadOf(payload)
    if (input === undefined) return queryDxyHistory()
    if (input.asOf !== undefined && typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    if (input.days !== undefined && (typeof input.days !== 'number' || !Number.isInteger(input.days))) {
      return { state: 'unavailable', reason: 'invalid-request' }
    }
    return queryDxyHistory({
      ...(input.asOf === undefined ? {} : { asOf: input.asOf }),
      ...(input.days === undefined ? {} : { days: input.days })
    })
  })
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryMacroReleases, payload => {
    if (!isMacroReleaseQuery(payload)) return { state: 'unavailable', failureCode: 'input-invalid' }
    return queryMacroReleases(payload)
  })
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeExpiries, payload => queryEventTradeExpiries(payload))
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeQueues, payload => {
    const input = payloadOf(payload)
    if (input === undefined) return queryMonkeyHandoffQueues()
    if (input.asOf !== undefined && typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    return queryMonkeyHandoffQueues(input.asOf === undefined ? {} : { asOf: input.asOf })
  })
  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradeExecutionBlocks, payload => {
    const input = payloadOf(payload) ?? {}
    if (input.eventKey !== undefined && typeof input.eventKey !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    if (input.recordId !== undefined && typeof input.recordId !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    if (input.since !== undefined && typeof input.since !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    if (input.limit !== undefined && (typeof input.limit !== 'number' || !Number.isInteger(input.limit))) {
      return { state: 'unavailable', reason: 'invalid-request' }
    }
    if (input.asOf !== undefined && typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    return queryEventTradeExecutionBlocks({
      ...(input.eventKey === undefined ? {} : { eventKey: input.eventKey }),
      ...(input.recordId === undefined ? {} : { recordId: input.recordId }),
      ...(input.since === undefined ? {} : { since: input.since }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
      ...(input.asOf === undefined ? {} : { asOf: input.asOf })
    })
  })

  register(productId, EVENT_TRADE_PUBLIC_QUERY_METHODS.queryEventTradePlan, payload => {
    const input = payloadOf(payload)
    if (input === undefined || typeof input.eventKey !== 'string' || input.eventKey.length === 0) {
      return { state: 'unavailable', reason: 'invalid-request' }
    }
    if (input.asOf !== undefined && typeof input.asOf !== 'string') return { state: 'unavailable', reason: 'invalid-request' }
    return queryEventTradePlan({
      eventKey: input.eventKey,
      ...(input.asOf === undefined ? {} : { asOf: input.asOf })
    })
  })

}
