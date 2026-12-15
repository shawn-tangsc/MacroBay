import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import type { MarketAnalysisRequestRefusalView, MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { AnalysisRefusalsBlock, type AnalysisRefusalsText } from './AnalysisRefusalsBlock'

/**
 * 失败页那一段（用户 2026-12-07）：运行失败 + 请求被拒**合并显示**，两类角标不同。
 *
 * 从 `MarketAnalysisTimeline` 抽出来的理由有两条：那份文件贴着 500 行门禁（499），
 * 而「请求被拒」这一栏必须挂在两个失败视图上（整页失败页与抽屉里的失败页签），
 * 不抽就得在两处各写一遍同样的四态判据——两处迟早不一致。
 *
 * 四态仍然是互斥的：加载 / 读不到 / 确实没有 / 有内容，只出一态（用户 2026-12-07 16:0x）。
 */
export type AnalysisFailuresText = Readonly<{
  loading: string
  /** 「确实没有失败」那一句（一句话，不用平台空态——用户 2026-11-30）。 */
  noFailedRuns: string
  /** 读不到时那一句（产品既有那句「这项数据暂时读不到，不是你没有」）。 */
  unreadable: string
  /** 「请求被拒」那一栏的文案。 */
  refusals: AnalysisRefusalsText
}>

export function AnalysisFailuresView(input: Readonly<{
  loading: boolean
  failed: boolean
  entries: readonly MarketAnalysisTimelineEntry[]
  shown: readonly MarketAnalysisTimelineEntry[]
  refusals?: readonly MarketAnalysisRequestRefusalView[]
  /**
   * 「确实没有」怎么画：整页失败页用**一句话**（用户 2026-11-30：别用平台空态把那件事说两遍）；
   * 抽屉里的失败页签沿用平台空态（与成功页签对齐）。这一处差别留在调用方，不在这里猜。
   */
  emptyKind: 'sentence' | 'state'
  onRetry: () => void
  renderDays: (entries: readonly MarketAnalysisTimelineEntry[]) => ReactElement[]
  text: AnalysisFailuresText
  resolveText: (key: string) => string
  formatTime: (iso: string) => string
  moduleNameOf: (moduleId: string | null) => string
}>): ReactElement {
  const { loading, failed, entries, shown, refusals, text } = input
  if (loading && entries.length === 0) return <LoadingState label={text.loading} minHeight={160} />
  if (failed && entries.length === 0) {
    return <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: input.onRetry }}
      productReason={{
        key: 'mi.analysisTimeline.failedRunsUnreadable',
        resolve: (key, _params) => key === 'mi.analysisTimeline.failedRunsUnreadable' ? text.unreadable : ''
      }}
      reasonCode="unreadable"
      size="md"
      state="error"
    />
  }
  /**
   * 「一条都没有」只在**读确实发生过**时才说（用户 2026-12-08 05:4x：失败明细静默变成空）。
   *
   * 判据是调用方给的 `loading`（这一读回来没有），**不是** `refusals` 在不在：
   * 老主进程的载荷本来就没有这一栏，把「不含这一栏」当成「还没读完」会让空页永远在加载
   * （抽屉那条用例就是这么红的）。`refusals: []` 与「这一读不含这一栏」都表示「没有请求被拒」。
   */
  if (entries.length === 0 && (refusals === undefined || refusals.length === 0)) {
    return input.emptyKind === 'sentence'
      ? <p className="mi-analysis-timeline__state">{text.noFailedRuns}</p>
      : <StateView reasonCode="not-yet" size="md" state="empty" />
  }
  return <>
    <AnalysisRefusalsBlock
      formatTime={input.formatTime}
      moduleNameOf={input.moduleNameOf}
      refusals={refusals}
      resolveText={input.resolveText}
      text={text.refusals}
    />
    {input.renderDays(shown)}
  </>
}
