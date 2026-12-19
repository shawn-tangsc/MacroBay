/**
 * 读侧运行状态归类（历史行的旧语义恢复）：只改读出来的显示状态，不改写库里的行。
 *
 * 旧行的 `failed + analysis-event-stale` 读成 `stale`，`failed + 合法低分(score=N)` 读成 `skipped`；
 * 其余保持原状态（`score-missing` 等仍是真失败）。纯函数，无文案、无存储依赖。
 * 对应原因表：`pages.intelligence.portal.analysisTimeline.failureReasons`。
 */
const VALID_BELOW_THRESHOLD = /^score=(\d+)$/u

export function analysisRunDisplayStatusOf<S extends string>(
  run: Readonly<{ status: S; failureCode?: string | null; failureDetailCode?: string | null }>
): S | 'stale' | 'skipped' {
  if (run.status !== 'failed') return run.status
  if (run.failureCode === 'analysis-event-stale') return 'stale'
  if (run.failureCode === 'analysis-news-score-below-threshold'
    && VALID_BELOW_THRESHOLD.test(run.failureDetailCode ?? '')) return 'skipped'
  return run.status
}
