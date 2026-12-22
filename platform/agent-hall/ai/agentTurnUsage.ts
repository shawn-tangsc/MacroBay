/**
 * AI 轮次的结构化用量（设计 §9.11）：统一入口自己累计，写侧不再自己拼 `payload.tokens`。
 *
 * 口径：
 *  - token 三项与 `calls` 按任务**求和**；`calls` 由调用方按框架报的次数给（一次调用算 1）；
 *  - `outputChars` 是字数，**永远单独放**，绝不冒充 token；
 *  - 终态行写 `payload.tokens`（沿用读口形状 `{ input?, output?, cached?, calls }`）；
 *    只有字数可得时写 `payload.outputChars`、`tokens` 缺席，并标 `tokensUnavailable: true`；
 *    一次都没调成 → `tokens: { calls: 0 }` + `tokensUnavailable: true`（不补 0 冒充花费）。
 */
export type AgentTurnUsage = Readonly<{
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  calls: number
  outputChars?: number
}>

function amountOf(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.round(value)
}

export function initialAgentTurnUsage(): AgentTurnUsage {
  return Object.freeze({ calls: 0 })
}

export function addAgentTurnUsage(
  total: AgentTurnUsage,
  usage: AgentTurnUsage | null | undefined
): AgentTurnUsage {
  if (usage === undefined || usage === null) return total
  const add = (left: number | undefined, right: unknown): number | undefined => {
    const value = amountOf(right)
    if (value === undefined) return left
    return (left ?? 0) + value
  }
  const inputTokens = add(total.inputTokens, usage.inputTokens)
  const outputTokens = add(total.outputTokens, usage.outputTokens)
  const cachedTokens = add(total.cachedTokens, usage.cachedTokens)
  const outputChars = add(total.outputChars, usage.outputChars)
  const calls = (total.calls ?? 0) + (amountOf(usage.calls) ?? 0)
  return Object.freeze({
    calls,
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(cachedTokens === undefined ? {} : { cachedTokens }),
    ...(outputChars === undefined ? {} : { outputChars })
  })
}

/** 终端行要并进 payload 的用量字段；入口独占 `tokens` / `tokensUnavailable` / `outputChars`。 */
export function agentTurnUsagePayloadOf(total: AgentTurnUsage): Readonly<Record<string, unknown>> {
  const hasTokens = total.inputTokens !== undefined || total.outputTokens !== undefined || total.cachedTokens !== undefined
  if (hasTokens) {
    return Object.freeze({
      tokens: Object.freeze({
        ...(total.inputTokens === undefined ? {} : { input: total.inputTokens }),
        ...(total.outputTokens === undefined ? {} : { output: total.outputTokens }),
        ...(total.cachedTokens === undefined ? {} : { cached: total.cachedTokens }),
        calls: total.calls
      }),
      ...(total.outputChars === undefined ? {} : { outputChars: total.outputChars })
    })
  }
  if (total.outputChars !== undefined) {
    // 只有字数：tokens 缺席（绝不拿字符数冒充 token）；调用发生过就只报字数。
    return Object.freeze({
      ...(total.calls === 0 ? { tokens: Object.freeze({ calls: 0 }) } : {}),
      outputChars: total.outputChars,
      tokensUnavailable: true
    })
  }
  return Object.freeze({
    tokens: Object.freeze({ calls: total.calls }),
    tokensUnavailable: true
  })
}
