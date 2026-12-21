import type { ReactElement } from 'react'

import { HallOutlet } from '@platform/agent-hall/desktop/HallOutlet'

/**
 * 殿挂进布局的那一块（2026-12-11）：抽屉（≤1303）与右栏（>1303）都用同一份节点。
 *
 * 为什么单独成文件：布局主文件到 500 行门禁；旧时间轴抽屉与抽屉头动作已删（2026-12-21），
 * 产品页只挂殿本体 `HallOutlet`；首页页头提供唯一的立即分析/生成帖子入口。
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
  resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => string
}>): ReactElement {
  return (
    <div className="mi-analysis-drawer__timeline" data-agent-hall>
      <HallOutlet resolveText={resolveHallText(input.resolveText)} />
    </div>
  )
}
