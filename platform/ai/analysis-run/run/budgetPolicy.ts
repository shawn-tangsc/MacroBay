/**
 * 分析线的额度已整体退役（用户 2026-12-13 第三次明确：分析线不要任何日/时额度与观察窗，
 * 只留语义闸——同故事去重、时效窗、失败退避、正文缺失必升级、免打扰）。
 *
 * 日额度、时额度、30 分钟合并窗、观察窗与六个额度拒绝码全部删掉；这里只留调用方还要的
 * 结果形状，不再有任何数字。要不要分析只由触发判据与模块闸决定。
 */
export type DailyQuota = Readonly<{ used: number; limit: number }>

export type BudgetDecision = Readonly<{
  decision: 'queued' | 'skipped'
  reasonCode: string | null
  /** 永远缺席：额度已退役。保留字段只为调用方的返回形状不变。 */
  dailyQuota?: DailyQuota
}>

export type AnalysisBudgetInput = Readonly<{ triggerKey: string; now: string }>

/** 额度退役后恒放行；调用方仍需先过各自的语义闸（去重、时新、退避、模块闸）。 */
export function decideBudget(_input: AnalysisBudgetInput): BudgetDecision {
  return { decision: 'queued', reasonCode: null }
}
