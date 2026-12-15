/**
 * 判读那一跳的工具预算与审计（用户 2026-12-12：申猴是 agent，必须带工具）。
 *
 * 预算**硬挡在 MCP 工具处理器**（只有那里能在调用发生前拒绝）；而 DSH 侧的 agent 回路不归我们，
 * 产品这里能做的只有两件，这一层就是那两件的判据：
 * 1. 运行结束后按 `toolCalls` 对一次账——用了几个、各是哪个工具、有没有超预算；
 * 2. 超了就记一条具名告警（说明硬挡没生效，是 bug 不是常态），不让它静默。
 *
 * 预算数字只有一处：`analysisToolBudgetPolicy`。别处不许再写 3 / 2 / 1。
 */

export const analysisToolBudgetPolicy = Object.freeze({
  /** 一次判读最多几次工具调用（用户 2026-12-12 定）。 */
  maxCalls: 3,
  /** 问另一只 Bot 的次数上限（辰龙 + 子鼠合计）。 */
  askBotMax: 2,
  /** 抓取（web_fetch + web_search）合计上限。 */
  webMax: 1
})

/** 端口回来的工具调用（只有名字与 id；入参与结果不在这条通道里）。 */
export type AnalysisToolCallRef = Readonly<{ name: string; callId: string | null }>

export type AnalysisToolAudit = Readonly<{
  total: number
  byTool: Readonly<Record<string, number>>
  /** 超预算的原因码；空数组＝按预算用完。 */
  overrunCodes: readonly string[]
}>

const isAskBot = (name: string): boolean => name === 'ask_bot'
const isWeb = (name: string): boolean => name === 'web_fetch' || name === 'web_search'

/** 一次运行的工具账：总数、按工具计数、超预算码（每个码只说一件事，不合并成一句）。 */
export function analysisToolAuditOf(calls: readonly AnalysisToolCallRef[]): AnalysisToolAudit {
  const byTool: Record<string, number> = {}
  let askBot = 0
  let web = 0
  for (const call of calls) {
    byTool[call.name] = (byTool[call.name] ?? 0) + 1
    if (isAskBot(call.name)) askBot += 1
    if (isWeb(call.name)) web += 1
  }
  const overrunCodes: string[] = []
  if (calls.length > analysisToolBudgetPolicy.maxCalls) overrunCodes.push('tool-budget-total')
  if (askBot > analysisToolBudgetPolicy.askBotMax) overrunCodes.push('tool-budget-ask-bot')
  if (web > analysisToolBudgetPolicy.webMax) overrunCodes.push('tool-budget-web')
  const frozen: Record<string, number> = {}
  for (const [name, count] of Object.entries(byTool)) frozen[name] = count
  return { total: calls.length, byTool: Object.freeze(frozen), overrunCodes: Object.freeze(overrunCodes) }
}
