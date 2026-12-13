import { Button } from 'antd'
import { Settings2 } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'

import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { analysisRunInFlight } from './analysisRunInFlight'
import { HallGroupSelfTestButton } from './HallGroupSelfTestButton'
import { HallPostGenerationButton } from './HallPostGenerationButton'
import { AnalysisRunTargetButton, type AnalysisRunTargetText } from './AnalysisRunTargetButton'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 主抽屉标题行右端的三颗（用户 2026-12-01）：**立即分析**、**失败明细**、**设置**。
 *
 * 为什么从列表抽屉搬过来：「读完结论想马上再跑一次，不该先去开列表」。搬过来之后，失败明细抽屉里
 * 不再有「立即分析」，设置也不再占它一头——一屏仍然各只有一颗。
 *
 * 运行态与菜单里那颗按钮**读同一个派生**（`analysisRunInFlight`）：跑的时候禁用 + 转圈，
 * 不留一个灰块让人猜；失败/拒绝的原因句由时间轴那一块的 `role="status"` 报，不在这里堆。
 */
const SETTINGS_LABEL_KEY = 'pages.intelligence.portal.analysisTimeline.settings'

export function AnalysisDrawerHeaderActions({ timeline, text, onOpenFailures, onOpenSettings }: Readonly<{
  timeline: Pick<UseMarketAnalysisTimelineResult, 'state' | 'requestState' | 'requestRefreshAnalysis'>
  text: Readonly<{ refreshAnalysis: string; failureList: string; settings: string; runTarget: AnalysisRunTargetText }>
  onOpenFailures: () => void
  onOpenSettings: () => void
}>): React.ReactElement {
  const inFlight = analysisRunInFlight(timeline)
  const resolveProductKey = useProductTextKey()
  return <>
    <AnalysisRunTargetButton
      inFlight={inFlight}
      label={text.refreshAnalysis}
      onRun={target => void timeline.requestRefreshAnalysis(target)}
      size="small"
      text={text.runTarget}
      variant="text"
    />
    {/* 测试群能力（用户 2026-12-12）：紧跟「立即分析」，点了跑真实链路，结果写在自己右边。 */}
    <HallGroupSelfTestButton
      label={resolveProductKey('pages.intelligence.portal.analysisTimeline.groupSelfTest')}
      runningLabel={resolveProductKey('pages.intelligence.portal.analysisTimeline.groupSelfTestRunning')}
    />
    {/* 生成帖子（用户 2026-12-13）：从新闻库捞一条素材，走新的发帖线，不改巳蛇现有链路。 */}
    <HallPostGenerationButton
      label={resolveProductKey('pages.intelligence.portal.analysisTimeline.postGeneration')}
    />
    <Button onClick={onOpenFailures} size="small" type="text">{text.failureList}</Button>
    <IconButton
      ariaLabelKey={SETTINGS_LABEL_KEY}
      icon={Settings2}
      onSelect={onOpenSettings}
      /* 解析器必须按键回答（零参版本会被平台守卫拦下：它等于把键吃掉）。 */
      resolveText={(key: string) => key === SETTINGS_LABEL_KEY ? text.settings : ''}
      size="sm"
      variant="plain"
    />
  </>
}
