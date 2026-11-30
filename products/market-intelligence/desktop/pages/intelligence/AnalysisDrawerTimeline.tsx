import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { MarketAnalysisTimeline, type MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 主抽屉上半屏：**内嵌的 AI 时间轴**（用户 2026-11-30）。
 *
 * 与完整列表抽屉同一份数据、同一个 hook，只是容器不同——不是第二个数据源。
 * 进完整列表那颗按钮**不在这一块里**：它挂在抽屉标题行（用户 2026-12-01：不要单独占一行），
 * 由 `AnalysisDrawerSurface` 的 `headerActions` 收下，一屏仍只有那一个入口。
 *
 * 为什么单独成文件：布局已经贴着 500 行上限，判据与呈现再挤在一起就没人敢动（2026-11-30
 * 体积门禁就是被这一处顶红的）。这里只负责这一块，开合与选中仍归布局。
 */
export function AnalysisDrawerTimeline({ timelineText, timeline, onOpenDetail, onOpenSettings }: Readonly<{
  timelineText: MarketAnalysisTimelineText
  timeline: UseMarketAnalysisTimelineResult
  onOpenDetail: (entry: MarketAnalysisTimelineEntry) => void
  onOpenSettings: () => void
}>): React.ReactElement {
  return <section className="mi-analysis-drawer__timeline">
    <MarketAnalysisTimeline
      embedded
      onOpenSettings={onOpenSettings}
      onSelect={onOpenDetail}
      text={timelineText}
      timeline={timeline}
    />
  </section>
}
