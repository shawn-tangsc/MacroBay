import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  isMacroRatesSnapshotQuery,
  macroRatesSnapshotPublicPolicy,
  parseMacroRatesSnapshot,
  type MacroRatesSnapshotView
} from '../../../../contracts/macro/macroRatesSnapshotContracts'
import type { MacroRatesSnapshot } from '../macroRatesSnapshotQuery'

const productId = 'market-intelligence'

/**
 * 主进程侧的读链 trace：与渲染端**同一个 marker**（`MI_DASHBOARD_READ_TRACE`），靠 `side: 'main'`
 * 区分。入口一行、响应前一行，后者带 `durationMs`（从入口算起）。
 *
 * 为什么要有它：2026-12-14 真机这次读耗时 10.0 秒，而 service 层直读真实库 p50 9ms。
 * 只靠渲染端分不清两种可能——主进程**入口就晚到**（事件循环被同步任务堵住、IPC 排队），
 * 还是入口准点、查询/序列化慢。这两行就是判据：入口 `at` 比渲染端 `read-start` 晚多少，
 * 以及入口到响应只有多少毫秒。
 */
type TraceLog = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export type MacroRatesSnapshotIpcQuery = Readonly<{ snapshot: () => MacroRatesSnapshot }>

export function registerMacroRatesIpc(
  register: ProductIpcRegistrar,
  query: MacroRatesSnapshotIpcQuery,
  deps?: Readonly<{ log?: TraceLog }>
): void {
  const trace = (phase: 'read-start' | 'read-settle', fields: Readonly<Record<string, unknown>>): void => {
    deps?.log?.('warn', 'dashboard.read-trace', {
      marker: 'MI_DASHBOARD_READ_TRACE',
      card: 'ust-rates',
      phase,
      gate: 'open',
      attempt: 0,
      sinceMountMs: 0,
      side: 'main',
      ...fields
    })
  }
  register(productId, macroRatesSnapshotPublicPolicy.method, async payload => {
    const enteredAt = Date.now()
    trace('read-start', { at: new Date(enteredAt).toISOString() })
    /** 响应发出前记一行；两条终点（校验失败 / 查询抛错）也走同一行，不另造 marker。 */
    const respond = (view: MacroRatesSnapshotView, reason?: string): MacroRatesSnapshotView => {
      trace('read-settle', {
        at: new Date().toISOString(),
        ok: view.state !== 'unavailable',
        reason: reason ?? view.state,
        durationMs: Date.now() - enteredAt
      })
      return view
    }
    try {
      if (!isMacroRatesSnapshotQuery(payload)) return respond(unavailable(), 'invalid-request')
      return respond(parseMacroRatesSnapshot(query.snapshot()) ?? unavailable())
    } catch {
      return respond(unavailable(), 'query-threw')
    }
  })
}

function unavailable(): MacroRatesSnapshotView {
  return Object.freeze({ state: 'unavailable' as const })
}
