import { Drawer } from '@platform/ui/components/drawer'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import type { MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import { TimelinePanel } from './TimelinePanel'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 完整列表抽屉：成功 / 失败两页签、日期分组、设置与「立即分析」。
 *
 * 用户 2026-11-30 定：主抽屉里内嵌的是一段可滚的时间轴，**完整历史与「失败」页签仍在这个抽屉里**，
 * 由主抽屉段头的按钮打开。两处同一份数据、同一个 hook（`useMarketAnalysisTimeline`），只是容器不同。
 *
 * 「发送到频道」已经挪进**详情抽屉**（跟着那一条走）：这里不再挂第二个发送入口。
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
    titleKey="pages.intelligence.portal.analysisDrawer.title">
    <TimelinePanel
      onOpenChange={props.onOpenChange}
      onOpenSettings={props.onOpenSettings}
      openEntry={props.openEntry}
      text={props.text}
      timeline={props.timeline}
    />
  </Drawer>
}
