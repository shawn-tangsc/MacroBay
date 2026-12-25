/**
 * 事件交易 · 丑牛发布级读口代理（B4a）：
 * 工作台轮播 / 事件队列 / 舞台倒计时通过本能力的 IPC 取 `event-watch.queryMacroReleases`，
 * 不在这里重算资格、阈值或模板（那些只在 event-watch 一处判）。
 */
import type { MacroReleaseQuery, MacroReleaseReadResult, MarketCalendarPage } from '@capabilities/event-watch/browser'
import { isMacroReleaseQuery } from '@capabilities/event-watch/browser'

export type EventWatchReleaseReadPort = Readonly<{
  queryMacroReleases?: (input: unknown) => Promise<MacroReleaseReadResult>
  /** 月历读口：同一能力公开读口已有的方法，辰龙只用它取月度/季度期权到期日程。 */
  queryMarketCalendarMonth?: (input: unknown) => MarketCalendarPage
}>

let configuredPort: EventWatchReleaseReadPort | undefined

export function configureEventWatchReleaseRead(port: EventWatchReleaseReadPort | undefined): void {
  configuredPort = port
}

export async function queryMacroReleases(input: MacroReleaseQuery): Promise<MacroReleaseReadResult> {
  // 辰龙事件交易走扩展范围（一级 12 码 + FOMC + 重点二级）；其它消费者仍用缺省范围。
  const scoped: MacroReleaseQuery = { ...input, scope: 'event-trade' }
  if (!isMacroReleaseQuery(scoped)) return { state: 'unavailable', failureCode: 'input-invalid' }
  const query = configuredPort?.queryMacroReleases
  if (query === undefined) return { state: 'unavailable', failureCode: 'query-unavailable' }
  try {
    return await query(scoped)
  } catch {
    return { state: 'unavailable', failureCode: 'query-unavailable' }
  }
}

/** 月历页转发：只读，不在这里重算到期或重要性。 */
export function queryEventTradeMarketCalendarMonth(input: unknown): MarketCalendarPage {
  const query = configuredPort?.queryMarketCalendarMonth
  if (query === undefined) return { state: 'unavailable', failureCode: 'query-unavailable' }
  try {
    return query(input)
  } catch {
    return { state: 'unavailable', failureCode: 'query-unavailable' }
  }
}
