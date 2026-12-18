import type { SignalAnalysisBadge } from '@capabilities/shared-contracts'

import type { SignalAnalysisStateView } from '../service/intelligence/analysis/signalAnalysisState'

/**
 * 服务侧的分析状态 → 能力层能读的最小徽章（架构师 2026-12-19 裁定）。
 *
 * 三档判断与旧模型逐值相等，映射只做一次、只在这里：
 * - 没有这一行 → `unknown`（说不清，不等于「没分析」）；
 * - 读者自己关掉 → `not-analysed`（责任在人，不写成系统没跑）；
 * - 还没轮到 / 已排上队 → `not-analysed`（等，不是结果）；
 * - `published` → `analysed`；
 * - `skipped` / `failed` / `stopped` → `read-failed`，原因码原样带出——
 *   账本原因域（`signal-*`）与运行原因域（`analysis-*`）由句子层分开查，这里不合并、不改写。
 */
export function toSignalAnalysisBadge(view: SignalAnalysisStateView | undefined): SignalAnalysisBadge {
  if (view === undefined) return { state: 'unknown' }
  if (view.analysisOffByReader) return { state: 'not-analysed', reason: 'analysis-off-by-reader' }
  switch (view.analysisState) {
    case 'not-triggered':
    case 'queued':
      return { state: 'not-analysed', reason: view.analysisState }
    case 'published':
      return { state: 'analysed' }
    case 'skipped':
    case 'failed':
    case 'stopped':
      return { state: 'read-failed', reason: view.analysisReason ?? view.analysisState }
  }
}
