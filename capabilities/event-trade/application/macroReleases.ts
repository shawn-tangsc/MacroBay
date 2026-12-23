/**
 * 事件交易 · 丑牛发布级读口代理（B4a）：
 * 工作台轮播 / 事件队列 / 舞台倒计时通过本能力的 IPC 取 `event-watch.queryMacroReleases`，
 * 不在这里重算资格、阈值或模板（那些只在 event-watch 一处判）。
 */
import type { MacroReleaseQuery, MacroReleaseReadResult } from '@capabilities/event-watch/browser'
import { isMacroReleaseQuery } from '@capabilities/event-watch/browser'

export type EventWatchReleaseReadPort = Readonly<{
  queryMacroReleases?: (input: unknown) => Promise<MacroReleaseReadResult>
}>

let configuredPort: EventWatchReleaseReadPort | undefined

export function configureEventWatchReleaseRead(port: EventWatchReleaseReadPort | undefined): void {
  configuredPort = port
}

export async function queryMacroReleases(input: MacroReleaseQuery): Promise<MacroReleaseReadResult> {
  if (!isMacroReleaseQuery(input)) return { state: 'unavailable', failureCode: 'input-invalid' }
  const query = configuredPort?.queryMacroReleases
  if (query === undefined) return { state: 'unavailable', failureCode: 'query-unavailable' }
  try {
    return await query(input)
  } catch {
    return { state: 'unavailable', failureCode: 'query-unavailable' }
  }
}
