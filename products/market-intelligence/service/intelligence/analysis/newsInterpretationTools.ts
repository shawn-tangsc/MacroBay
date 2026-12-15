/**
 * 申猴可以**自己查**的工具（用户 2026-12-09：「申猴要自己调用工具去查验核实数据」）。
 *
 * 三条约束：
 * 1. 名单**不在这里另编**——从角色声明（`agentRoles` 的 `toolIds`）取，角色增删自动跟随；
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
export function newsVerificationToolNames(toolIds: readonly string[]): readonly string[] {
  return toolIds.filter(toolId => !WRITE_TOOL_PATTERN.test(toolId))
}

/** 角色声明里被剔掉的写工具（守卫用例断言它为空）。 */
export function newsVerificationWriteToolsOf(toolIds: readonly string[]): readonly string[] {
  return toolIds.filter(toolId => WRITE_TOOL_PATTERN.test(toolId))
}

/** 给模型的一句指令：**不是我们给的数就去查**，查不到就如实说没有。 */
export function newsVerificationInstruction(language: 'zh-CN' | 'en-US'): string {
  return language === 'zh-CN'
    ? '正文里要用到的数字，如果不是我给你的那几条读数，请**自己调用工具核实**；核实不到的，如实说没有，不要编一个看起来合理的数。'
    : 'For any number in the body that is not one of the readings I gave you, **call a tool to verify it yourself**; if you cannot verify it, say so plainly instead of inventing a plausible number.'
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
