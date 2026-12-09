import { platformWebSearchSessionToolName } from '@platform/ai/agent-platform/tools/platformWebTools'
import { assistantWebSearchToolNames } from '@platform/ai/web-search/assistant/assistantWebSearchTools'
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
 * 舆情（申猴）那档：**只读工具 + 内置 `web_fetch`**。
 *
 * 名单不在这里另编——角色声明里的 `toolIds` 过滤掉写工具（用户 2026-12-09），
 * 再补一个 DSH 内置的网页读取（用户同日：「webfetch 这个不是基础工具吗？」——
 * 只来了一条标题、没有正文时，它用内置工具去读原文，不另造第二个出入口）。
 *
 * `web_search` 仍不给：申猴的判断依据应当是**我们给的读数 + 这条新闻原文**，
 * 不是它自己去搜来的说法（那是「拿搜索当依据」，2026-12-09 口径）。
 */
export function newsSentimentAllowedToolsOfRole(): readonly string[] {
  const role = agentRoles.find(candidate => candidate.zodiacKey === 'news-sentiment')
  // 名字取自平台那份内置工具名常量，不另写字符串（改名时编译期就断）。
  const webFetch = assistantWebSearchToolNames.find(name => name === 'web_fetch')
  return Object.freeze([...newsVerificationToolNames(role?.toolIds ?? []), ...(webFetch === undefined ? [] : [webFetch])])
}

/** 这一档该给哪些工具：只有宏观那档给联网，其余返回 undefined（＝沿用 bot 自己那套，行为不变）。 */
export function analysisDshAllowedToolsFor(zodiacKey: string | undefined): readonly string[] | undefined {
  if (zodiacKey === 'macro-calendar') return MACRO_ANALYSIS_ALLOWED_TOOLS
  // 申猴：允许它自己查（核实读数）。给的是**只读**子集，写工具一律不进。
  if (zodiacKey === 'news-sentiment') return newsSentimentAllowedToolsOfRole()
  return undefined
}
