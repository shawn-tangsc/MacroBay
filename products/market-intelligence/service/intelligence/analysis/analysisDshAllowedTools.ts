import { platformWebSearchSessionToolName } from '@platform/ai/agent-platform/tools/platformWebTools'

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

/** 这一档该给哪些工具：只有宏观那档给，其余返回 undefined（＝沿用 bot 自己那套，行为不变）。 */
export function analysisDshAllowedToolsFor(zodiacKey: string | undefined): readonly string[] | undefined {
  return zodiacKey === 'macro-calendar' ? MACRO_ANALYSIS_ALLOWED_TOOLS : undefined
}
