/**
 * 「这条信号的分析到哪一步」的**最小视图**：只带状态与原因码，不带任何服务型字段。
 *
 * 能力包读到的是这一层，不是产品的账本行与运行状态：`analysisOffByReader`（读者自己关掉）、
 * 账本原因码、运行失败码都属于产品/服务，留在产品侧映射。
 *
 * **判别式联合，不是可选字段**：`reason?` + `reasonDomain?` 会脱钩；写成联合，「有原因必有域」
 * 由类型保证。四态是**读者的下一步**，不是内部阶段：
 *
 * - `analysed` — 跑完了，有结果可看；
 * - `not-analysed` — 还没有结果可看（还没轮到、已排队、或账本里还没有这一行）；不冒充「未知」，
 *   也不需要读者做什么；
 * - `read-failed` — 分析跑过但没成，原因码 + 码表域说明该去哪张表查；
 * - `unknown` — 只有一种：读者自己在设置里关掉了自动分析（`off-by-reader`）。这是唯一需要读者
 *   动手的情况，所以它不混进 `read-failed`（读失败要重试，功能被关掉要去打开，动作不同）。
 *
 * 码一律不上屏：渲染层按 `(state, reason, reasonDomain)` 查句子，查不到落「原因没记录」。
 */

/** 原因码属于哪张真实存在的表：每个值都必须对应一张表，没有表就不加值。 */
export type SignalAnalysisReasonDomain =
  /**
   * 决策原因，**两张表、有顺序**：
   * ① `pages.intelligence.portal.dashboard.signalAnalysis.boardReasons`（牌子常量：不进账本的那些）
   * ② `pages.intelligence.portal.analysisTimeline.triggerStatus.reasons`（账本判定原因）。
   * 先①后②是行为的一部分（`signal-below-baseline` 只在①里），不算第四域。
   */
  | 'decision-ledger'
  /** 运行失败码：`pages.intelligence.portal.analysisTimeline.failureReasons`。 */
  | 'analysis-run'
  /** 运行中止原因：`pages.intelligence.portal.dashboard.signalAnalysis.stoppedReasons`
   *  （`run-cancelled` / `run-superseded` / `run-unrecognized` / `run-expired`）。 */
  | 'analysis-stop'

export type SignalAnalysisBadge =
  | Readonly<{ state: 'analysed' }>
  | Readonly<{ state: 'not-analysed' }>
  | Readonly<{ state: 'read-failed'; reason: string; reasonDomain: SignalAnalysisReasonDomain }>
  | Readonly<{ state: 'unknown'; reason: 'off-by-reader' }>

/** 运行中止原因闭集：`signalAnalysisState` 的投射器从这里取，码表与守卫同读这一份。 */
export const SIGNAL_ANALYSIS_STOP_REASONS = Object.freeze([
  'run-cancelled',
  'run-superseded',
  'run-unrecognized',
  'run-expired'
] as const)

export const signalAnalysisBadgePolicy = Object.freeze({
  version: 'signalAnalysisBadge.v2',
  states: Object.freeze(['analysed', 'not-analysed', 'read-failed', 'unknown'] as const),
  reasonDomains: Object.freeze(['decision-ledger', 'analysis-run', 'analysis-stop'] as const)
})

export function isSignalAnalysisBadge(value: unknown): value is SignalAnalysisBadge {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (!signalAnalysisBadgePolicy.states.includes(record.state as SignalAnalysisBadge['state'])) return false
  if (record.state === 'read-failed') {
    return typeof record.reason === 'string' && record.reason.length > 0 &&
      signalAnalysisBadgePolicy.reasonDomains.includes(record.reasonDomain as SignalAnalysisReasonDomain)
  }
  if (record.state === 'unknown') return record.reason === 'off-by-reader'
  return true
}
