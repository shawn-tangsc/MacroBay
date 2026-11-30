import { Drawer } from '@platform/ui/components/drawer'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import type { MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 失败明细抽屉：**只列失败的解析**（用户 2026-12-01）。
 *
 * 成功的时间轴在主抽屉里已经有了，所以这里不再画页签、也不再列成功行——同一份数据的第二个视图，
 * 不重复。设置与「立即分析」都搬到了主抽屉标题行，这里一颗动作都没有；点一行进失败详情
 * （具名原因、打开会话、模型原始输出）。
 *
 * 仍然与主抽屉**同一个 hook、同一份条目**（`useMarketAnalysisTimeline`），只是容器与筛选不同。
 */
export function AnalysisTimelineDrawer(props: {
  open: boolean
  text: MarketAnalysisTimelineText
  timeline: UseMarketAnalysisTimelineResult
  openEntry?: MarketAnalysisTimelineEntry
  onOpenChange: (entry: MarketAnalysisTimelineEntry | undefined) => void
  /** 宿主的「打开 AI 分析设置」入口：给了它，时间线就不再自己挂一个设置对话框。 */
  onOpenSettings?: () => void
  onClose: () => void
}): React.ReactElement {
  const resolveProductText = useProductTextKey()
  return <Drawer
    className="mi-analysis-timeline-drawer"
    destroyOnHidden
    mode="modal"
    onClose={props.onClose}
    open={props.open}
    resolveText={resolveProductText}
    size="large"
    titleKey="pages.intelligence.portal.analysisDrawer.failureList">
    <MarketAnalysisTimeline
      failuresOnly
      onSelect={entry => { props.onOpenChange(entry); void props.timeline.select(entry) }}
      {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
      text={props.text}
      timeline={props.timeline}
    />
  </Drawer>
}
