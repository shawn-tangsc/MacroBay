import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { formatShellDay } from '@platform/ui/time/shellTimeFormat'

/**
 * 时间轴的两条视图共用「按显示日分组」：日期只在日期条上出现一次，行内不再重复（用户 2026-11-30）。
 *
 * 抽出来的理由：`MarketAnalysisTimeline.tsx` 贴着 500 行门禁，这段判据与行渲染混在一起时
 * 每次加一个视图都会顶线。分组规则本身只有一处，调用方只把行渲染函数传进来。
 */
export function withDaySeparators(
  entries: readonly MarketAnalysisTimelineEntry[],
  timeZone: string,
  renderEntry: (entry: MarketAnalysisTimelineEntry) => React.ReactElement
): React.ReactElement[] {
  const nodes: React.ReactElement[] = []
  let currentDay: string | null = null
  for (const entry of entries) {
    const day = formatShellDay(entry.occurredAt, timeZone) ?? entry.occurredAt.slice(0, 10)
    if (day !== currentDay) {
      currentDay = day
      nodes.push(<p className="mi-analysis-timeline__day" data-day={day} key={`day-${day}`}>{day}</p>)
    }
    nodes.push(renderEntry(entry))
  }
  return nodes
}
