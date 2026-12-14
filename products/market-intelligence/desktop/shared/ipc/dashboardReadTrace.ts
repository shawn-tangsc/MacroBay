/**
 * 看板读链的统一 trace（架构师 2026-12-14 定案，第一批）。
 *
 * marker 只有一个：`MI_DASHBOARD_READ_TRACE`。一行一条 JSON，键固定为
 * `{marker, card, phase, gate, attempt, sinceMountMs, at}`；`reason` / `durationMs` 是可选附加，
 * 只在 read-settle 与封顶时出现。走 renderer 的 console.warn，与 `MI_DASHBOARD_CELL_READ_TIMEOUT`
 * 同一条通道（桌面端 `logs/app.log` 的 `event=console-message`）。
 *
 * `sinceMountMs` 是从这一读点第一次挂载算起的毫秒数（渲染进程模块级时钟），不是本次挂载：
 * 组件被重挂载时它继续增长，才看得出「等了多久」而不是「这一帧刚挂上」。
 */
export const DASHBOARD_READ_TRACE_MARKER = 'MI_DASHBOARD_READ_TRACE'

export type DashboardReadTracePhase = 'mount' | 'gate' | 'read-start' | 'read-settle' | 'first-row'

/** 卡门的四态（第二批的 `CardGate` 同名字段；第一批只有 open / off 两种能判）。 */
export type DashboardReadTraceGate = 'pending' | 'open' | 'off' | 'unreadable'

export function logDashboardReadTrace(input: Readonly<{
  card: string
  phase: DashboardReadTracePhase
  gate: DashboardReadTraceGate
  attempt?: number
  sinceMountMs?: number
  at?: number
  reason?: string
  durationMs?: number
  ok?: boolean
}>): void {
  console.warn(JSON.stringify({
    marker: DASHBOARD_READ_TRACE_MARKER,
    card: input.card,
    phase: input.phase,
    gate: input.gate,
    attempt: input.attempt ?? 0,
    sinceMountMs: Math.max(0, Math.round(input.sinceMountMs ?? 0)),
    at: new Date(input.at ?? Date.now()).toISOString(),
    ...(input.ok === undefined ? {} : { ok: input.ok }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    ...(input.durationMs === undefined ? {} : { durationMs: Math.round(input.durationMs) })
  }))
}
