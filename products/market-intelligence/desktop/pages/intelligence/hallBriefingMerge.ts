import { CALENDAR_BROADCAST_ENTRY_TRIGGER_KEY } from '../../../contracts/analysisTriggerOrigin'
import type { MarketAnalysisBriefingEntry, MarketAnalysisBroadcastEntry, MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'

/**
 * 日报那一栏 → 时间轴行（**薄层，只在这里**）。
 *
 * 架构师签的终态是服务端唯一读口 `listHallTimeline` 返回一个列表；在那之前渲染层先合并两栏，
 * 换单栏时**只改这一个函数**，列表组件不用动。
 *
 * 形状：徽记取唯一表（`dailyBriefing` → 🐰 卯兔）、来源名「日报」、`triggerKey` 用一个登记过的
 * 精确键族 `briefing.entry`（渲染层据此取徽记，不解析任何别的键）、点开带 `briefingRef`。
 */
export function briefingEntryOf(briefing: MarketAnalysisBriefingEntry): MarketAnalysisTimelineEntry {
  return {
    id: briefing.id,
    eventGroupId: `briefing:${briefing.briefingRef.editionDate}`,
    analysisRunId: null,
    kind: 'analysis',
    status: briefing.status === 'failed' ? 'failed' : 'published',
    occurredAt: briefing.occurredAt,
    summaryRef: null,
    safeTitle: briefing.safeTitle,
    safeExcerpt: briefing.safeExcerpt,
    version: 1,
    runKey: briefing.runKey,
    failureCode: briefing.failureCode,
    triggerStatus: null,
    triggerKey: 'briefing.entry',
    groupType: null,
    groupSubject: null,
    briefingRef: briefing.briefingRef
  }
}

/** 日历播报那一行 → 时间轴行（同样只在这一处：页面上不另拼）。 */
export function broadcastEntryOf(broadcast: MarketAnalysisBroadcastEntry): MarketAnalysisTimelineEntry {
  return {
    id: broadcast.id,
    eventGroupId: `broadcast:${broadcast.broadcastRef.scheduledAt}`,
    analysisRunId: null,
    kind: 'analysis',
    status: 'published',
    occurredAt: broadcast.occurredAt,
    summaryRef: null,
    safeTitle: broadcast.safeTitle,
    safeExcerpt: broadcast.safeExcerpt,
    version: 1,
    runKey: broadcast.runKey,
    failureCode: null,
    triggerStatus: null,
    triggerKey: CALENDAR_BROADCAST_ENTRY_TRIGGER_KEY,
    groupType: null,
    groupSubject: null,
    broadcastRef: broadcast.broadcastRef
  }
}

/** 几栏按时刻混排（一期/一次一条；同刻时分秒相同时按 id 定序，保证稳定）。 */
export function mergeHallEntries(
  entries: readonly MarketAnalysisTimelineEntry[],
  briefings: readonly MarketAnalysisBriefingEntry[] | undefined,
  broadcasts?: readonly MarketAnalysisBroadcastEntry[] | undefined
): readonly MarketAnalysisTimelineEntry[] {
  const extra = [
    ...(briefings === undefined ? [] : briefings.map(briefingEntryOf)),
    ...(broadcasts === undefined ? [] : broadcasts.map(broadcastEntryOf))
  ]
  if (extra.length === 0) return entries
  return [...entries, ...extra]
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || right.id.localeCompare(left.id))
}

/**
 * 失败页那一栏：分析失败行来自按运行分页的读口，日报失败行来自日报那一栏——
 * 两边都要在「失败」页出现，按时刻混排（一期一条）。没有日报失败行时原样返回。
 */
export function mergeFailedBriefings(
  failed: readonly MarketAnalysisTimelineEntry[],
  briefings: readonly MarketAnalysisBriefingEntry[] | undefined
): readonly MarketAnalysisTimelineEntry[] {
  const fromBriefings = mergeHallEntries([], briefings).filter((entry) => entry.status === 'failed')
  if (fromBriefings.length === 0) return failed
  return [...fromBriefings, ...failed].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || right.id.localeCompare(left.id))
}
