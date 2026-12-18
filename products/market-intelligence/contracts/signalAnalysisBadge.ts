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
 * - `skipped` → `read-failed` + `decision-ledger`（账本决策原因表）；
 * - `failed` → `read-failed` + `analysis-run`（运行失败码表）；
 * - `stopped` → `read-failed` + `analysis-stop`（运行中止原因表：`run-cancelled` / `run-superseded` /
 *   `run-unrecognized` / `run-expired`）。
 *
 * 没有原因码时退回阶段名当码：句子层查不到就落「原因没记录」，与搬前一致，不编原因。
 */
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
      return { state: 'read-failed', reason: view.analysisReason ?? 'skipped', reasonDomain: 'decision-ledger' }
    case 'failed':
      return { state: 'read-failed', reason: view.analysisReason ?? 'failed', reasonDomain: 'analysis-run' }
    case 'stopped':
      return { state: 'read-failed', reason: view.analysisReason ?? 'stopped', reasonDomain: 'analysis-stop' }
  }
}
