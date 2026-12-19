/**
 * 搬迁转发壳（A3 market-open）：正文在 `capabilities/market-open/analysis/sessionOpenPlanRound.ts`。
 *
 * 产品旧调用方这一轮改引 `@capabilities/market-open`；C8 删旧时删本文件。
 */
export {
  runSessionPlanRound,
  sessionPlanFrom,
  sessionPlanGap,
  type SessionPlanRoundOutcome
} from '@capabilities/market-open'
