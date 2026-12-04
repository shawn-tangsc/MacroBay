import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { analysisPosterBadgeForRun, type AnalysisPosterBadgeForRun } from './analysisPosterBadges'

/**
 * 时间轴上「日报那一行」的三处判断（从列表组件抽出来：那份文件贴着行数门禁，且这三条要能单测）。
 *
 * 徽记走**唯一那张表**（`dailyBriefing` → 🐷 亥猪，精确键 `briefing.entry`，不解析前缀）；
 * 点开进**那一期日报**（带 `briefingRef`），分析行照旧；失败句子走日报自己的文案表，裸码不上屏。
 */
export function runBadgeOf(entry: MarketAnalysisTimelineEntry): AnalysisPosterBadgeForRun | undefined {
  return entry.briefingRef === undefined
    ? analysisPosterBadgeForRun({ moduleId: entry.moduleId, triggerKey: entry.triggerKey ?? entry.triggerStatus?.triggerKey })
    : analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'briefing.entry' })
}

export function activateOf(
  entry: MarketAnalysisTimelineEntry,
  hooks: Readonly<{
    onOpenDailyBriefing?: (edition: Readonly<{ editionDate: string; periodId: string }>) => void
    onSelect?: (entry: MarketAnalysisTimelineEntry) => void
    select: () => void
  }>
): (() => void) | undefined {
  if (entry.briefingRef !== undefined) {
    const edition = entry.briefingRef
    return hooks.onOpenDailyBriefing === undefined ? undefined : () => hooks.onOpenDailyBriefing!(edition)
  }
  return () => (hooks.onSelect ? hooks.onSelect(entry) : hooks.select())
}

export function failureSentenceOf(
  entry: MarketAnalysisTimelineEntry,
  text: Readonly<{ failureReasons: Readonly<Record<string, string>> }>,
  resolve: (key: string) => string
): string | undefined {
  if (entry.status !== 'failed') return undefined
  if (entry.briefingRef !== undefined) return resolve('pages.intelligence.portal.dailyBriefing.failed')
  return entry.failureCode === null || entry.failureCode === undefined ? undefined : text.failureReasons[entry.failureCode]
}
