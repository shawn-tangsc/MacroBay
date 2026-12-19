/**
 * 资金面「平静日」判据已归 `@capabilities/funds-ledger`（C6）；产品分析路由仍从这里取，
 * 实际实现与策略只在能力包 `analysis/capitalQuietDay.ts` 一份。
 */
export {
  capitalQuietDayPolicy,
  decideCapitalQuietDay,
  type CapitalQuietDayDecision,
  type CapitalQuietDayPolicy
} from '@capabilities/funds-ledger/browser'
