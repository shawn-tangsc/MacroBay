/**
 * 申猴可以**自己查**的工具（用户 2026-12-09：「申猴要自己调用工具去查验核实数据」）。
 *
 * 三条约束：
 * 1. 名单**不在这里另编**——从角色声明（`agentRoles` 的 `tools`）取，角色增删自动跟随；
 * 2. **只读**：写工具（配置、增删改、提交）一律不进白名单。判据不是名单，是动词词根——
 *    名单来自角色，这条守卫防的是「以后有人往角色里塞一个写工具」；
 * 3. 工具失败不阻塞：查不到照样出稿，只把「这次没核实到」记录下来。
 *
 * 关于编号：**读数的 A/B/C 是题面给的引用方式**（第 2 问按编号答，代码映射回 evidenceRefId），
 * 已废的只有「受众标签也列九类编号」那一套——受众是开放题，模型自己说。
 * 这两件事别混：编号是引用格式，不是穷举语义。
 */
const WRITE_TOOL_PATTERN = /(?:^|_)(?:set|update|upsert|delete|remove|create|add|save|submit|approve|cancel|run|configure|toggle)(?:_|$)/u

/** 只读工具名过滤：把角色里声明的写工具剔掉（并留给守卫用例报告）。 */
export function newsVerificationToolNames(tools: readonly string[]): readonly string[] {
  return tools.filter(toolId => !WRITE_TOOL_PATTERN.test(toolId))
}

/** 角色声明里被剔掉的写工具（守卫用例断言它为空）。 */
export function newsVerificationWriteToolsOf(tools: readonly string[]): readonly string[] {
  return tools.filter(toolId => WRITE_TOOL_PATTERN.test(toolId))
}

/**
 * 给模型的一句指令（#88）：题面已给的原文/事实/读数/历史/画像/交接候选就是本次数据源，
 * 不重复调用读取工具；缺的数字如实说明，不编造。正文缺失时的 web_fetch/web_search 三级兜底
 * 仍在用户题面单独给出（不改工具预算/审计）。
 */
export function newsVerificationInstruction(language: 'zh-CN' | 'en-US'): string {
  return language === 'zh-CN'
    ? '原文包/题面已给出本条新闻的原文、事实、读数、历史背景、关注方向与交接候选；这些就是本次数据源，数字与出处以题面为准。不要调用 get_news_sentiment_item、query_news_sentiment、get_news_material、get_evidence_excerpt 重复读取；题面没有的数字不要编，如实说明缺。'
    : 'The source pack / prompt already provides this news item\'s article, facts, readings, history, interests and handoff candidates; use them as this run\'s data source and take numbers and citations from the prompt; do not call get_news_sentiment_item, query_news_sentiment, get_news_material or get_evidence_excerpt to re-read them; do not invent numbers the prompt does not contain, say plainly what is missing.'
}

/**
 * 一次运行的工具使用审计：调了哪些工具、各几次、失败几次。
 *
 * 为什么单独成形状：读者问「这条到底核过没有」时，答案必须能一眼给出，而不是去翻会话。
 * 工具失败**不影响出稿**——这里只记账。
 */
export type NewsToolCallRecord = Readonly<{ toolId: string; ok: boolean }>

export type NewsToolAudit = Readonly<{
  total: number
  failures: number
  byTool: Readonly<Record<string, Readonly<{ calls: number; failures: number }>>>
}>

export function newsToolAuditOf(records: readonly NewsToolCallRecord[]): NewsToolAudit {
  const byTool: Record<string, { calls: number; failures: number }> = {}
  let failures = 0
  for (const record of records) {
    const bucket = byTool[record.toolId] ?? { calls: 0, failures: 0 }
    bucket.calls += 1
    if (!record.ok) {
      bucket.failures += 1
      failures += 1
    }
    byTool[record.toolId] = bucket
  }
  const frozen: Record<string, Readonly<{ calls: number; failures: number }>> = {}
  for (const [toolId, bucket] of Object.entries(byTool)) frozen[toolId] = Object.freeze({ ...bucket })
  return Object.freeze({ total: records.length, failures, byTool: Object.freeze(frozen) })
}

/** 审计落一行结构化日志（读取方按 marker 捞）。 */
export function logNewsToolAudit(runId: string, audit: NewsToolAudit): void {
  console.log(JSON.stringify({
    marker: 'MI_NEWS_VERIFICATION_TOOLS', runId,
    total: audit.total, failures: audit.failures, byTool: audit.byTool
  }))
}
