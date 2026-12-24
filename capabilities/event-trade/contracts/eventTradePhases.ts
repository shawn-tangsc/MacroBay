/**
 * 事件交易 · 触发相位与幂等记录（辰龙技术契约 §1 / §9.8 B5，2026-12-24）。
 *
 * 一次事件三个相位：发布前预案（plan）/ 发布后结论（conclusion）/ 到期复盘（expiry-review）。
 * 触发键由 macro-research 三个分析档认领（`eventTradeProfileDeclarations`）。
 * `conclusion` / `expiry-review` 按 `(eventKey, phase)` 幂等：同一事件同一相位至多请求一次；
 * `plan` 按用户 2026-12-25 口径持续刷新：同一事件可多次出预案，每次新结果覆盖为最新版，
 * `phase_runs` 的 plan 行只记最近一次请求时刻（供刷新节奏判断）。
 */
export type EventTradePhase = 'plan' | 'conclusion' | 'expiry-review'

export const EVENT_TRADE_TRIGGER_KEY_BY_PHASE = Object.freeze({
  plan: 'event-trade.plan',
  conclusion: 'event-trade.conclusion',
  'expiry-review': 'event-trade.expiry-review'
} as const)

export const EVENT_TRADE_WORK_SWEEP_JOB_ID = 'event-trade.workSweep'

export type EventTradePhaseRun = Readonly<{
  eventKey: string
  phase: EventTradePhase
  requestedAt: string
  /** requested＝已入队分析运行；unavailable＝当拍入队不可用（下一拍重试）。 */
  status: 'requested' | 'unavailable'
  eventName: string
  detail?: string
}>
