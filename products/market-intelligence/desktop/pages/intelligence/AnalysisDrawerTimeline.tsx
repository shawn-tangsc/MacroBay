import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { AnalysisDrawerHeaderActions } from './AnalysisDrawerHeaderActions'
import type { AnalysisRunTargetText } from './AnalysisRunTargetButton'
import { MarketAnalysisTimeline, type MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import { BroadcastAttemptsSection } from './BroadcastAttemptsSection'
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
export function AnalysisDrawerTimeline({ timelineText, timeline, onOpenDetail, onOpenDailyBriefing, onOpenCalendar, onOpenSettings, onOpenFailures, showHeaderActions = false, text }: Readonly<{
  timelineText: MarketAnalysisTimelineText
  timeline: UseMarketAnalysisTimelineResult
  onOpenDetail: (entry: MarketAnalysisTimelineEntry) => void
  /** 时间轴上日报那一行点开：进那一期日报。 */
  onOpenDailyBriefing?: (edition: Readonly<{ editionDate: string; periodId: string }>) => void
  /** 时间轴上日历播报那一行点开：去日历看那一场。 */
  onOpenCalendar?: (month: string) => void
  onOpenSettings: () => void
  onOpenFailures: () => void
  /**
   * 宽档右栏没有抽屉标题行，三颗动作（立即分析 / 失败明细 / 设置）画在块自己头上；
   * 窄档它们在抽屉标题行里，这里不重复画——一屏仍然各只有一颗。
   */
  showHeaderActions?: boolean
  text: Readonly<{ refreshAnalysis: string; failureList: string; settings: string; runTarget: AnalysisRunTargetText }>
}>): React.ReactElement {
  return <section className="mi-analysis-drawer__timeline">
    {showHeaderActions ? <header className="mi-analysis-drawer__section-head">
      <AnalysisDrawerHeaderActions
        onOpenFailures={onOpenFailures}
        onOpenSettings={onOpenSettings}
        text={text}
        timeline={timeline}
      />
    </header> : null}
    <MarketAnalysisTimeline
      embedded
      onOpenDailyBriefing={onOpenDailyBriefing}
      onOpenCalendar={onOpenCalendar}
      onOpenSettings={onOpenSettings}
      onSelect={onOpenDetail}
      text={timelineText}
      timeline={timeline}
    />
    {/* 「已发布」列表之后：播报尝试的复盘区（失败尝试不进上面那一栏）。 */}
    <BroadcastAttemptsSection attempts={timeline.state.broadcastAttempts} onOpenCalendar={onOpenCalendar}
      onRefresh={() => { void timeline.load() }} />
  </section>
}
