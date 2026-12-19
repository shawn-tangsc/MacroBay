/**
 * 非失败终态（stale / skipped / cancelled / superseded）的中性状态行（2026-12-20）：
 * 「上次分析未发布」＋该码的原因句（failureReasons 优先，其次 failure.details，如 restart-expired）。
 * 抽成小模块只为 `MarketAnalysisTimeline` 的体积门禁（500 行）。
 */
export function endedAttemptSentenceOf(
  attempt: Readonly<{ failureCode?: string | null }> | undefined,
  attemptFailed: string,
  failureReasons: Readonly<Record<string, string>>,
  failureDetails?: Readonly<Record<string, string>>
): string | undefined {
  if (attempt === undefined) return undefined
  const code = attempt.failureCode
  const reason = code === null || code === undefined ? undefined : (failureReasons[code] ?? failureDetails?.[code])
  return [attemptFailed, reason]
    .filter((part): part is string => part !== undefined && part !== '')
    .join('：')
}
