/**
 * 这一组下一份摘要的版本号（2026-12-09 从 `marketAnalysisLine` 抽成一处，语义不变）。
 *
 * **取同组已知的最大版本 + 1**，不取「当前摘要指针那一版 + 1」：修正（correction）不推进组指针
 * （首屏只由首次分析推进），只按指针算会让每次重跑都得到同一个号，撞 `unique(event_group_id, version)`。
 * 所以：有 `latestSummaryVersion` 就用它（`max(version)`）；没有（窄测试替身）才回落到指针版本。
 */
export function nextSummaryVersionOf(
  repository: Readonly<{
    latestSummaryVersion?: (eventGroupId: string) => number
    getSummary?: (id: string) => Readonly<{ version: number }> | undefined
  }>,
  eventGroupId: string,
  currentSummaryId: string | null | undefined
): number {
  const latest = repository.latestSummaryVersion?.(eventGroupId)
    ?? (currentSummaryId ? repository.getSummary?.(currentSummaryId)?.version ?? 0 : 0)
  return latest + 1
}
