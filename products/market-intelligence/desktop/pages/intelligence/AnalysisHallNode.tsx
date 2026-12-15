import type { ReactElement } from 'react'

import type { AnalysisRunTargetText } from './AnalysisRunTargetButton'
import { AnalysisDrawerHeaderActions } from './AnalysisDrawerHeaderActions'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { ZodiacHallContainer } from './zodiacHall/ZodiacHallContainer'

/**
 * 殿挂进布局的那一块（2026-12-11）：抽屉（≤1303）与右栏（>1303）都用同一份节点。
 *
 * 为什么单独成文件：布局主文件到 500 行门禁；这里只是「外壳 + 三颗动作 + 殿容器」的拼装，
 * 没有布局状态，抽出来不动行为。**旧时间轴（AnalysisDrawerTimeline）不再渲染**（S5 再清文件），
 * 两套同画就是真机那次「字压字」。
 *
 * 动作：宽档没有抽屉标题行，三颗画在块自己头上（`__section-head`）；窄档的同一份节点进抽屉，
 * 动作在抽屉标题行里，所以 `compact` 时不画这一段。
 */
export function AnalysisHallNode(input: Readonly<{
  compact: boolean
  resolveText: (key: string) => string
  timeline: Pick<UseMarketAnalysisTimelineResult, 'state' | 'requestState' | 'requestRefreshAnalysis'>
  text: Readonly<{
    refreshAnalysis: string
    failureList: string
    settings: string
    runTarget: AnalysisRunTargetText
  }>
  onOpenFailures: () => void
  onOpenSettings: () => void
}>): ReactElement {
  return (
    <div className="mi-analysis-drawer__timeline" data-agent-hall>
      {input.compact ? null : (
        <div className="mi-analysis-drawer__section-head">
          <AnalysisDrawerHeaderActions
            onOpenFailures={input.onOpenFailures}
            onOpenSettings={input.onOpenSettings}
            text={input.text}
            timeline={input.timeline}
          />
        </div>
      )}
      <ZodiacHallContainer resolveText={input.resolveText} />
    </div>
  )
}
