/**
 * 非失败终态（stale / skipped / cancelled / superseded）的中性状态行（2026-12-20）：
 * 有原因句（failureReasons 优先，其次 failure.details，如 restart-expired）时用产品文案表的整句模板
 * `attemptNotPublished`；没有原因时只说 `attemptFailed`。分隔符与标点走 i18n，不在代码里手拼。
 * 抽成小模块只为 `MarketAnalysisTimeline` 的体积门禁（500 行）。
 */
export function endedAttemptSentenceOf(
  attempt: Readonly<{ failureCode?: string | null }> | undefined,
  resolveProductText: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  text: Readonly<{
    attemptFailed: string
    failureReasons: Readonly<Record<string, string>>
    failure?: Readonly<{ details?: Readonly<Record<string, string>> }>
  }>
): string | undefined {
  if (attempt === undefined) return undefined
  const code = attempt.failureCode
  const reason = code === null || code === undefined ? undefined : (text.failureReasons[code] ?? text.failure?.details?.[code])
  if (reason === undefined || reason === '') return text.attemptFailed
  const sentence = resolveProductText('pages.intelligence.portal.analysisTimeline.attemptNotPublished', { reason })
  return sentence === '' ? text.attemptFailed : sentence
}
