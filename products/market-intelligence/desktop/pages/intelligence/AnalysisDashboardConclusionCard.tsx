import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { LatestAnalysisConclusionCard, type LatestConclusionText } from './LatestAnalysisConclusionCard'
import type { AnalysisDetailText } from './AnalysisConclusionDetail'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 看板顶部那张「最新 AI 结论」卡（宽档 portal 进 agent 栏顶部，窄档搬进左抽屉）。
 *
 * 为什么单独成文件：它要拼五处文案（工作区、时间轴、读不到那一句、重试、失败码人话），
 * 全写在 500 行的布局里既顶体积门禁，也让「哪句话来自哪张表」看不出来。这里只做拼装，
 * 开合、选中与 portal 目标仍归布局。
 */
export function AnalysisDashboardConclusionCard({ detailText, workspaceText, timelineText, timeline, resolveWorkspaceText, onOpenDetail, onOpenTimeline, onOpenAnalysisSettings }: Readonly<{
  detailText: AnalysisDetailText
  workspaceText: LatestConclusionText
  timelineText: Readonly<{ retryAnalysis: string; failureReasons: Readonly<Record<string, string>>; enableAnalysis: string; analysisOffHint: string }>
  timeline: UseMarketAnalysisTimelineResult
  resolveWorkspaceText: (key: string) => string
  onOpenDetail: (entry: MarketAnalysisTimelineEntry) => void
  onOpenTimeline: () => void
  onOpenAnalysisSettings: () => void
}>): React.ReactElement {
  return <LatestAnalysisConclusionCard
    text={detailText}
    // 读不到时用 productText 里既有那口径句（与抽屉同一句），不另写一版。
    workspaceText={{
      ...workspaceText,
      conclusionUnreadable: resolveWorkspaceText('pages.intelligence.portal.data.drawerUnavailable'),
      // 重试按钮的字与失败码的人话都复用时间轴那一份：两处各写一句，改一处就会分叉。
      retryAnalysis: timelineText.retryAnalysis,
      failureReasons: timelineText.failureReasons
    }}
    timeline={timeline}
    onOpenDetail={onOpenDetail}
    onOpenTimeline={onOpenTimeline}
    onOpenAnalysisSettings={onOpenAnalysisSettings}
    openTimelineLabel={''}
    enableAnalysisLabel={timelineText.enableAnalysis}
    analysisOffHint={timelineText.analysisOffHint}
  />
}
