/**
 * 「这条信号的分析到哪一步」的**最小视图**：只带状态与原因码，不带任何服务型字段。
 *
 * 能力包读到的是这一层，不是产品的账本行与运行状态：`analysisOffByReader`（读者自己关掉）、
 * 账本原因码、运行失败码都属于产品/服务，留在产品侧映射。
 *
 * 四态是**读者的下一步**，不是内部阶段：
 * - `analysed` — 跑完了，有结果可看；
 * - `not-analysed` — 还没轮到、读者关掉了，或规则按设计不分析；带码说明是哪一种；
 * - `read-failed` — 分析跑过但没成（跳过 / 失败 / 中止），原因在码里；
 * - `unknown` — 没有这一行，读了也说不清。
 *
 * 码一律不上屏：渲染层按码查句子，查不到落「原因没记录」。
 */
export type SignalAnalysisBadgeState = 'analysed' | 'not-analysed' | 'read-failed' | 'unknown'

export type SignalAnalysisBadge = Readonly<{ state: SignalAnalysisBadgeState; reason?: string }>

export const signalAnalysisBadgePolicy = Object.freeze({
  version: 'signalAnalysisBadge.v1',
  states: Object.freeze(['analysed', 'not-analysed', 'read-failed', 'unknown'] as const)
})

export function isSignalAnalysisBadge(value: unknown): value is SignalAnalysisBadge {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (!signalAnalysisBadgePolicy.states.includes(record.state as SignalAnalysisBadgeState)) return false
  return record.reason === undefined || typeof record.reason === 'string'
}
