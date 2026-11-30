import { Button } from 'antd'

import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { MarketAnalysisTimeline, type MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 主抽屉上半屏：**内嵌的 AI 时间轴**（用户 2026-11-30）。
 *
 * 与完整列表抽屉同一份数据、同一个 hook，只是容器不同——不是第二个数据源。段头那颗按钮是进
 * 完整列表（成功/失败两页签、设置、立即分析）的**唯一**入口；宽档没有这张抽屉，那条路由卡片头
 * 上的「分析时间轴」承担，所以同一时刻只会出现一个入口。
 *
 * 为什么单独成文件：布局已经贴着 500 行上限，判据与呈现再挤在一起就没人敢动（2026-11-30
 * 体积门禁就是被这一处顶红的）。这里只负责这一块，开合与选中仍归布局。
 */
export function AnalysisDrawerTimeline({ text, timelineText, timeline, onOpenDetail, onOpenFullList, onOpenSettings }: Readonly<{
  /** 「完整列表」那颗按钮的字（`analysisDrawer.fullList`：与抽屉标题不撞车）。 */
  text: string
  timelineText: MarketAnalysisTimelineText
  timeline: UseMarketAnalysisTimelineResult
  onOpenDetail: (entry: MarketAnalysisTimelineEntry) => void
  onOpenFullList: () => void
  onOpenSettings: () => void
}>): React.ReactElement {
  return <section className="mi-analysis-drawer__timeline">
    {/* 段头只在右端留「完整列表」按钮：左边那行标题与抽屉标题撞车（用户 2026-11-30
        「不要上面的分析这个标题了呀」），进完整列表的入口仍只有这一颗。 */}
    <header className="mi-analysis-drawer__section-head">
      <Button onClick={onOpenFullList} size="small" type="text">{text}</Button>
    </header>
    <MarketAnalysisTimeline
      embedded
      onOpenSettings={onOpenSettings}
      onSelect={onOpenDetail}
      text={timelineText}
      timeline={timeline}
    />
  </section>
}
