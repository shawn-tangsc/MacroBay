/**
 * 事件交易 · 「判断要做、执行不了」读口（技术契约 §10.2）。
 *
 * 只读 `event_trade_execution_blocks`；读不到是 `unavailable`（不是空态）。
 * 这些记录不是建议：不进「现在 · 纸面建议」、纸面记录、复盘与命中率，也不推通知。
 */
import type { EventTradeExecutionBlock, EventTradeExecutionBlocksView } from '../contracts/eventTradeRecords'
import { configuredEventTradeStore } from './readModels'

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500

export type QueryEventTradeExecutionBlocksInput = Readonly<{
  eventKey?: string
  recordId?: string
  since?: string
  limit?: number
  asOf?: string
}>

export function queryEventTradeExecutionBlocks(input: QueryEventTradeExecutionBlocksInput = {}): EventTradeExecutionBlocksView {
  const asOf = input.asOf ?? new Date().toISOString()
  if (!Number.isFinite(Date.parse(asOf))) return { state: 'unavailable', reason: 'invalid-as-of' }
  if (input.since !== undefined && !Number.isFinite(Date.parse(input.since))) {
    return { state: 'unavailable', reason: 'invalid-since' }
  }
  if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1)) {
    return { state: 'unavailable', reason: 'invalid-limit' }
  }
  const store = configuredEventTradeStore()
  if (store === undefined) return { state: 'unavailable', reason: 'not-wired' }
  const all = store.readExecutionBlocks()
  if (all === undefined) return { state: 'unavailable', reason: 'store-unreadable' }
  const sinceMs = input.since === undefined ? undefined : Date.parse(input.since)
  const limit = Math.min(input.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
  const filtered: EventTradeExecutionBlock[] = all.filter((block) => {
    if (input.eventKey !== undefined && block.eventKey !== input.eventKey) return false
    if (input.recordId !== undefined && block.recordId !== input.recordId) return false
    if (sinceMs !== undefined && Date.parse(block.createdAt) < sinceMs) return false
    return true
  })
  const blocks = filtered.slice(-limit)
  return blocks.length === 0
    ? { state: 'empty', asOf }
    : { state: 'available', asOf, blocks: Object.freeze(blocks) }
}
