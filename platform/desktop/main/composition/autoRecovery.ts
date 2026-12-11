/**
 * 自动换段的判断表（2026-12-12 用户定：换段是治病，不是万能药；用错就丢上下文）。
 *
 * 要换段：JSON 解析类错误、上下文超限、连续 2 次同码失败、ds-bot 报 overflow/block。
 * 不换段：content_filter（换模型，记 switch-model-needed）、普通超时/网络错误（只重试）。
 */
export type AutoRecoveryAction = 'renew-context' | 'switch-model' | 'retry-only'

const JSON_PARSE = /Failed to parse the request body as JSON|unexpected end of hex escape/i
const CONTEXT_LIMIT = /context_length_exceeded|too many tokens|maximum context/i
const DS_BOT_OVERFLOW = /\b(overflow|block)\b/i
const CONTENT_FILTER = /content_filter|INPUT_CONTENT_BLOCKED|content filter/i
const TIMEOUT_OR_NETWORK = /timeout|timed out|network|ECONN|ENOTFOUND|socket/i

export function autoRecoveryActionOf(input: Readonly<{
  errorText: string
  /** 同一 bot 会话连续同码失败次数（含本次）。 */
  consecutiveSameCodeFailures?: number
}>): AutoRecoveryAction {
  const text = input.errorText
  // 内容审核优先：换段没用，必须换模型（巳蛇那次 400 就是这种）。
  if (CONTENT_FILTER.test(text)) return 'switch-model'
  if (JSON_PARSE.test(text)) return 'renew-context'
  if (CONTEXT_LIMIT.test(text)) return 'renew-context'
  if (DS_BOT_OVERFLOW.test(text)) return 'renew-context'
  if ((input.consecutiveSameCodeFailures ?? 0) >= 2) return 'renew-context'
  if (TIMEOUT_OR_NETWORK.test(text)) return 'retry-only'
  // 不认识的错误不擅自换段（换段会丢上下文），交给调用方按普通失败处理。
  return 'retry-only'
}

export type AutoRecoveryOutcome<T> =
  | Readonly<{ status: 'ok'; result: T; recovered: boolean }>
  | Readonly<{ status: 'switch-model'; result: T; errorText: string }>
  | Readonly<{ status: 'failed'; result: T; errorText: string; renewed: boolean }>

/**
 * 急救：撞上「历史坏了」→ 换段 → **把刚才那条请求原样重发一次**（只一次，不循环）。
 * 内容审核不换段（换模型）；重发再失败就如实报出去。
 */
export async function recoverFromContextError<T>(input: Readonly<{
  errorTextOf: (result: T) => string | undefined
  resend: () => Promise<T>
  renew: () => Promise<boolean>
  consecutiveSameCodeFailures?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): Promise<AutoRecoveryOutcome<T>> {
  const first = await input.resend()
  const errorText = input.errorTextOf(first)
  if (errorText === undefined) return Object.freeze({ status: 'ok' as const, result: first, recovered: false })
  const action = autoRecoveryActionOf({ errorText, ...(input.consecutiveSameCodeFailures === undefined ? {} : { consecutiveSameCodeFailures: input.consecutiveSameCodeFailures }) })
  if (action === 'switch-model') {
    input.log?.('switch-model-needed', { errorText: errorText.slice(0, 200) })
    return Object.freeze({ status: 'switch-model' as const, result: first, errorText })
  }
  if (action !== 'renew-context') {
    // 普通超时/网络错误：只重试一次，不换段。
    const retried = await input.resend()
    const retriedError = input.errorTextOf(retried)
    return retriedError === undefined
      ? Object.freeze({ status: 'ok' as const, result: retried, recovered: true })
      : Object.freeze({ status: 'failed' as const, result: retried, errorText: retriedError, renewed: false })
  }
  const renewed = await input.renew()
  if (!renewed) input.log?.('auto-recovery-renew-failed', { errorText: errorText.slice(0, 200) })
  if (!renewed) return Object.freeze({ status: 'failed' as const, result: first, errorText, renewed: false })
  const resent = await input.resend()
  const resentError = input.errorTextOf(resent)
  input.log?.('auto-recovered', { originalError: errorText.slice(0, 200), result: resentError === undefined ? 'ok' : 'failed' })
  return resentError === undefined
    ? Object.freeze({ status: 'ok' as const, result: resent, recovered: true })
    : Object.freeze({ status: 'failed' as const, result: resent, errorText: resentError, renewed: true })
}
