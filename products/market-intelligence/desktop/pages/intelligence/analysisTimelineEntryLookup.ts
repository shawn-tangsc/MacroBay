import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'

/**
 * 按 id 找回被点开的那一行。
 *
 * 时间轴与失败页是**两条独立的读**（游标语义不同，失败行只在 `failedRuns` 里）。只查前者会让
 * 点开的失败行找不到条目：抽屉拿到 `undefined`，读者看到「点了没反应」——而失败行现在是有内容的。
 */
export function findOpenTimelineEntry(
  entries: readonly MarketAnalysisTimelineEntry[],
  failedEntries: readonly MarketAnalysisTimelineEntry[],
  id: string | undefined
): MarketAnalysisTimelineEntry | undefined {
  if (id === undefined) return undefined
  return entries.find(entry => entry.id === id) ?? failedEntries.find(entry => entry.id === id)
}
