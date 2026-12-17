import type { DatabaseSync } from 'node:sqlite'

import type { AgentTurnUsage } from '@platform/agent-hall/ai/agentTurnUsage'

/**
 * 分析运行 → 统一入口的用量输入（§9.11）。**不再在这里拼 `payload.tokens`**：
 * 这里只把 DSH 会话日志里的逐次调用（或缺日志时的调用次数）报成 `AgentTurnUsage[]`，
 * 由 `beginAgentTask` 句柄/入口自己累计、自己写终态行。
 *
 * 三条硬规矩不变：
 * 1. 只报真拿到的：拿不到 token 就只给 `calls`（不写 0 冒充花费）；
 * 2. **绝不拿字符数冒充 token**；
 * 3. 每次模型调用是一条用量（`calls: 1`），多次调用由入口求和。
 */

/** 一次调用的用量。服务端报了哪一段就写哪一段；没报的键不出现。 */
export type RunCallUsage = Readonly<{ input?: number; output?: number; cached?: number }>

/** 只认有限的非负整数；别的（NaN、负数、字符串）当缺席——坏值不许混进事实。 */
function countOf(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.round(value)
}

/**
 * 这一单调了几次模型：`mi_analysis_io` 一次调用一行。
 *
 * 读失败返回 `undefined`（不是 0）：表打不开与「没调过」对读者是两件事。
 */
export function analysisCallCountOf(database: DatabaseSync, runId: string): number | undefined {
  try {
    const row = database.prepare('select count(*) as count from mi_analysis_io where analysis_run_id=?').get(runId) as { count?: unknown } | undefined
    const count = Number(row?.count)
    return Number.isInteger(count) && count >= 0 ? count : undefined
  } catch {
    return undefined
  }
}

/**
 * 把这一单的逐次用量报给统一入口（每条 `calls: 1`，由入口累计）。
 * 注入的逐次用量优先；否则按 `mi_analysis_io` 的调用次数报一条只带 `calls` 的用量。
 * 一次调用都没有/数不出来 → `undefined`（入口终态写 `calls: 0` + `tokensUnavailable: true`）。
 */
export function runUsageInputsOf(
  database: DatabaseSync,
  runId: string,
  usages?: readonly RunCallUsage[]
): readonly AgentTurnUsage[] | undefined {
  if (usages !== undefined && usages.length > 0) {
    return usages.map((usage) => {
      const input = countOf(usage.input)
      const output = countOf(usage.output)
      const cached = countOf(usage.cached)
      return Object.freeze({
        calls: 1,
        ...(input === undefined ? {} : { inputTokens: input }),
        ...(output === undefined ? {} : { outputTokens: output }),
        ...(cached === undefined ? {} : { cachedTokens: cached })
      })
    })
  }
  const recorded = analysisCallCountOf(database, runId)
  return recorded !== undefined && recorded > 0 ? Object.freeze([Object.freeze({ calls: recorded })]) : undefined
}
