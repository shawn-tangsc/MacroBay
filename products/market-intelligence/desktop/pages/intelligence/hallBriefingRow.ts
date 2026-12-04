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
  if (entry.briefingRef !== undefined) {
    // 日报的码到句子有**日报自己那张表**（`dashboard.dailyBriefing.aiSettings.failure`），这里只查它；
    // 查不到就说「原因没有记录」——裸码上屏比没有原因更糟，而「读不到」和「没有原因」也不能混。
    const code = entry.failureCode
    const reason = (code === null || code === undefined
      ? ''
      : resolve(`pages.intelligence.portal.dashboard.dailyBriefing.aiSettings.failure.${code}`))
      || resolve('pages.intelligence.portal.analysisTimeline.briefingFailedUnknownReason')
    return resolve('pages.intelligence.portal.analysisTimeline.briefingFailed').replace('{reason}', reason)
  }
  return entry.failureCode === null || entry.failureCode === undefined ? undefined : text.failureReasons[entry.failureCode]
}

/**
 * 日报行整行可点时，读屏念出的那句**可访问名**（用户 2026-12-04）。
 *
 * 整行是一个动作、没有可见按钮，所以名字必须说清「打开的是哪一期」——只有「日报」两个字，
 * 读屏听起来和上面几十行没有区别。时刻走调用方传进来的统一格式化（读者时区），这里不拼日期。
 */
export function briefingOpenLabelOf(
  entry: MarketAnalysisTimelineEntry,
  resolve: (key: string) => string,
  formattedTime: string
): string | undefined {
  if (entry.briefingRef === undefined) return undefined
  return resolve('pages.intelligence.portal.analysisTimeline.openBriefingEdition').replace('{time}', formattedTime)
}

/**
 * 日报行在身份行下面显示的那一句导读。
 *
 * 分析行的摘要是「结论摘录」，要过一遍方向词剥离与可读化；日报行的导读是**编辑写的那句话本身**，
 * 一个字都不该改，所以两者共用同一个元素与样式，但这一层只返回原文（空导读返回 `undefined`，
 * 那一行就干脆不画——不写「暂无导读」；失败行只放具名原因，也不放导读）。
 */
export function briefingExcerptOf(entry: MarketAnalysisTimelineEntry): string | undefined {
  if (entry.briefingRef === undefined || entry.status === 'failed') return undefined
  const text = entry.safeExcerpt?.trim()
  return text === undefined || text === '' ? undefined : text
}
