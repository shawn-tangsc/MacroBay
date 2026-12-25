import { platformWebSearchSessionToolName } from '@platform/ai/web-search/platformWebTools'
import { webSearchToolNames } from '@platform/ai/web-search/tools/webSearchToolNames'
import { intelligenceAgentRoles } from '../agents/roles'
import { newsVerificationToolNames } from './newsInterpretationTools'
import { newsAnalysisAuthorOfZodiacKey } from './newsAnalysisAuthors'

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
 * 名单不在这里另编——角色声明里的 `tools` 过滤掉写工具（用户 2026-12-09），
 * 再补一个 DSH 内置的网页读取（用户同日：「webfetch 这个不是基础工具吗？」——
 * 只来了一条标题、没有正文时，它用内置工具去读原文，不另造第二个出入口）。
 *
 * `web_search` 也给（用户 2026-12-09：「正文拿不到时申猴要有 websearch 的能力」）：
 * 三级兜底的最后一级——原文链接抓不到时按标题搜同一件事，一次运行最多 1 次，
 * 搜到的内容只用于「发生了什么」那一段并标明来源，不当成我们的读数。
 */
export function newsSentimentAllowedToolsOfRole(): readonly string[] {
  const role = intelligenceAgentRoles.find(candidate => candidate.zodiacKey === 'news-sentiment')
  // 名字取自平台那份内置工具名常量，不另写字符串（改名时编译期就断）。
  const webTools = webSearchToolNames.filter(name => name === 'web_fetch' || name === 'web_search')
  return Object.freeze([...newsVerificationToolNames(role?.tools ?? []), ...webTools])
}

/** 这一档该给哪些工具：只有宏观那档与舆情给联网，其余返回 undefined（＝沿用 bot 自己那套，行为不变）。 */
export function analysisAllowedToolsFor(zodiacKey: string | undefined): readonly string[] | undefined {
  if (zodiacKey === 'macro-calendar') return MACRO_ANALYSIS_ALLOWED_TOOLS
  // 新闻分析作者池（申猴旧档 + 白尾/朱尾/青尾/墨尾）：同一份只读工具子集 + web_fetch/web_search。
  if (zodiacKey === 'news-sentiment' || newsAnalysisAuthorOfZodiacKey(zodiacKey) !== undefined) {
    return newsSentimentAllowedToolsOfRole()
  }
  return undefined
}
