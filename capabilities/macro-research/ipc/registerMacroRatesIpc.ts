import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  isMacroRatesSnapshotQuery,
  macroRatesSnapshotPublicPolicy,
  parseMacroRatesSnapshot,
  type MacroRatesSnapshotView
} from '../contracts/macroRatesSnapshotContracts'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'

/**
 * 主进程侧的读链 trace：与渲染端**同一个 marker**（`MI_DASHBOARD_READ_TRACE`），靠 `side: 'main'`
 * 区分。入口一行、响应前一行，后者带 `durationMs`（从入口算起）。
 */
type TraceLog = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export type MacroRatesSnapshotIpcQuery = Readonly<{ snapshot: () => MacroRatesSnapshot }>

export function registerMacroRatesIpc(
  productId: string,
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
