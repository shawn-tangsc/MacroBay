import { platformWebSearchSessionToolName } from '@platform/ai/agent-platform/tools/platformWebTools'
import { agentRoles } from '../../../contracts/agentRoles'
import { newsVerificationToolNames } from './newsInterpretationTools'

/**
 * 哪条分析档可以联网（Chief 2026-12-07 拍板：走仓内端口契约，不去配仓外 bot profile）。
 *
 * 用户口径：「宏观分析不能局限在平台数据上，没有就必须自己上网取，真没有再说没有」。
 * 所以只有宏观这条线（辰龙，`macro-calendar` 与 `ust-rates` 两个模块同属一档）拿到联网两件；
 * 其余分析档一个都不给，免得别的档也开始抄外网数字。
 *
 * 名单来源：`web_search` 直接用平台那份会话工具名常量（与日报线 `dailyBriefAgentAllowedTools`
 * 同一份名字来源，不另写字符串）；`web_fetch` 是 DSH 侧内置名。两条都在这里登记一次，
 * 端口那头只负责透传。
 */
export const MACRO_ANALYSIS_ALLOWED_TOOLS = Object.freeze([
  platformWebSearchSessionToolName,
  'web_fetch'
] as const)

/**
 * 舆情（申猴）那档：**只读工具**，名单不在这里另编——直接取角色声明里的 `toolIds`
 * （用户 2026-12-09：「按申猴角色已声明的那组」）。以后角色加/减工具，这里自动跟着变。
 */
export function newsSentimentAllowedToolsOfRole(): readonly string[] {
  const role = agentRoles.find(candidate => candidate.zodiacKey === 'news-sentiment')
  return Object.freeze(newsVerificationToolNames(role?.toolIds ?? []))
}

/** 这一档该给哪些工具：只有宏观那档给联网，其余返回 undefined（＝沿用 bot 自己那套，行为不变）。 */
export function analysisDshAllowedToolsFor(zodiacKey: string | undefined): readonly string[] | undefined {
  if (zodiacKey === 'macro-calendar') return MACRO_ANALYSIS_ALLOWED_TOOLS
  // 申猴：允许它自己查（核实读数）。给的是**只读**子集，写工具一律不进。
  if (zodiacKey === 'news-sentiment') return newsSentimentAllowedToolsOfRole()
  return undefined
}
