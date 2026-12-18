import type { SignalAnalysisBadge } from '@capabilities/shared-contracts'

import type { SignalAnalysisStateView } from '../service/intelligence/analysis/signalAnalysisState'

/**
 * 服务侧的分析状态 → 能力层能读的最小徽章（架构师 2026-12-19 裁定：判别式联合）。
 *
 * 映射只做一次、只在这里，四态与旧句子层输入逐值相等：
 * - 没有这一行 → `not-analysed`（还没有结果可看，不需要读者做什么；`unknown` 在本契约里只留给
 *   「读者关掉了」——那是唯一需要他动手的情况）；
 * - 读者自己关掉 → `unknown` + `off-by-reader`；
 * - 还没轮到 / 已排队 → `not-analysed`；
 * - `published` → `analysed`；
 * - `skipped` → `read-failed` + `decision-ledger`（先查牌子常量表 `signalAnalysis.boardReasons`，
 *   再查账本判定原因表 `analysisTimeline.triggerStatus.reasons`）；
 * - `failed` → `read-failed` + `analysis-run`（运行失败码表 `analysisTimeline.failureReasons`）；
 * - `stopped` → `read-failed` + `analysis-stop`（运行中止原因表 `signalAnalysis.stoppedReasons`：
 *   `run-cancelled` / `run-superseded` / `run-unrecognized` / `run-expired`）。
 *
 * 没有原因码时**不拿阶段名冒充码**：给 `SIGNAL_ANALYSIS_UNRECORDED_REASON`，句子层直接落
 * 「原因没记录」。拿 `'failed'` 当码只是碰巧表里没有同名键，哪天加了同名键句子会静默改字。
 */
export const SIGNAL_ANALYSIS_UNRECORDED_REASON = 'unrecorded'

export function toSignalAnalysisBadge(view: SignalAnalysisStateView | undefined): SignalAnalysisBadge {
  if (view === undefined) return { state: 'not-analysed' }
  if (view.analysisOffByReader) return { state: 'unknown', reason: 'off-by-reader' }
  switch (view.analysisState) {
    case 'not-triggered':
    case 'queued':
      return { state: 'not-analysed' }
    case 'published':
      return { state: 'analysed' }
    case 'skipped':
      return { state: 'read-failed', reason: view.analysisReason ?? SIGNAL_ANALYSIS_UNRECORDED_REASON, reasonDomain: 'decision-ledger' }
    case 'failed':
      return { state: 'read-failed', reason: view.analysisReason ?? SIGNAL_ANALYSIS_UNRECORDED_REASON, reasonDomain: 'analysis-run' }
    case 'stopped':
      return { state: 'read-failed', reason: view.analysisReason ?? SIGNAL_ANALYSIS_UNRECORDED_REASON, reasonDomain: 'analysis-stop' }
  }
}
