import type { ReactElement } from 'react'

import type { AnalysisRunTargetText } from './AnalysisRunTargetButton'
import { AnalysisDrawerHeaderActions } from './AnalysisDrawerHeaderActions'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { HallOutlet } from '@platform/agent-hall/desktop/HallOutlet'
// 业务详情页的注册由产品页面模块自己加载（壳不 import 产品、不替产品加载业务注册）。
import './zodiacHall/zodiacHallDetailModules'
// 头像 URL 表在这里求值；首页冷启动另由 manifest 的 rendererBootModules 保证（壳启动时求值）。
import './agentHallAvatars'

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
/** 产品文案解析口适配：壳殿用真实 actorKey 拼兜底动作词键，这里映射到产品的角色后缀键。 */
function resolveHallText(
  resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => string
): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  const ACTION_PREFIX = 'pages.intelligence.portal.dashboard.workLog.hall.action.'
  return (key, params) => {
    if (key.startsWith(ACTION_PREFIX)) {
      return resolveText(`${ACTION_PREFIX}${key.slice(ACTION_PREFIX.length).replace(/^zodiac-/, '')}`, params)
    }
    return resolveText(key, params)
  }
}

export function AnalysisHallNode(input: Readonly<{
  compact: boolean
  resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => string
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
      <HallOutlet resolveText={resolveHallText(input.resolveText)} />
    </div>
  )
}
