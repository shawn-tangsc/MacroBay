/**
 * 辰龙 · 月度 / 季度期权到期日程（用户 2026-12-26 定：只做月度与季度大到期，不做日/周到期）。
 *
 * 只读到期时刻，不套宏观发布分支，也不触发 AI 分析；工作台仅用它做「到期前 24 小时 / 到期后 4 小时」
 * 的短窗波动提醒。
 */
export type EventTradeExpiryItem = Readonly<{
  /** 到期日 `YYYY-MM-DD`（UTC）。 */
  day: string
  /** 源给的到期时刻（UTC 规范瞬时）。 */
  at: string
  kind: 'monthly' | 'quarterly'
}>

export type EventTradeExpiriesView =
  | Readonly<{ state: 'available'; asOf: string; items: readonly EventTradeExpiryItem[] }>
  | Readonly<{ state: 'unavailable'; reason: 'invalid-request' | 'not-wired' | 'query-unavailable' }>
