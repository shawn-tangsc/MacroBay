/**
 * 嵌入宿主子进程「退出之后怎么办」的判据（唯一一处，2026-12-09）。
 *
 * 背景：54562 那次掉线，日志里只有「ready」，**没有退出码**——是崩了还是被系统收了，查不出来。
 * 所以这里先定义两件事，且都可单测：
 * 1. 退出那行日志写什么（code / signal / uptimeMs / intentional）；
 * 2. 退出后要不要自动拉起（只拉一次；我们主动杀的绝不拉；第二次失败放弃，不搞崩溃循环）。
 */

export type ChildExitFacts = Readonly<{
  code: number | null
  signal: string | null
  /** 这个子进程活了多久（毫秒）；拿不到给 null。 */
  uptimeMs: number | null
  /** 是不是我们自己杀的（stop / restart）。 */
  intentional: boolean
}>

/** 退出日志的字段（调用方负责拼成一行 `bypass-embed.child exit …`）。 */
export function childExitLogFields(facts: ChildExitFacts): Record<string, unknown> {
  return {
    code: facts.code,
    signal: facts.signal,
    uptimeMs: facts.uptimeMs,
    intentional: facts.intentional
  }
}

export type ChildExitDecision =
  /** 非主动退出、本次会话还没自动拉起过 → 5 秒后拉一次。 */
  | { action: 'restart'; delayMs: number }
  /** 非主动退出，但已经拉过一次 → 放弃，留给用户手动起。 */
  | { action: 'give-up' }
  /** 我们自己的 stop / restart → 什么都不做。 */
  | { action: 'none' }

/**
 * @param attempts 本次会话里已经自动拉起过几次（不是退出次数）。
 */
export function decideChildExit(facts: ChildExitFacts, attempts: number): ChildExitDecision {
  if (facts.intentional) return { action: 'none' }
  if (attempts >= 1) return { action: 'give-up' }
  return { action: 'restart', delayMs: 5_000 }
}

/** 一次退出的完整解释：日志字段 + 它是不是「上一代」+ 当前代接下来怎么办。 */
export type ChildExitResolution = Readonly<{
  logFields: Record<string, unknown>
  /**
   * true = 上一代（被 restart 换掉的）迟到的退出。
   * 它只解释它自己：调用方**不许**清当前句柄、不许改状态、不许加自动拉起计数。
   * 2026-12-09 真机：restart 之后旧进程的退出晚 1–2 毫秒才到，共享标记已被新一代重置，
   * 于是上一代的退出被当成「自己崩了」，新一代刚起来就被判死，自动拉起再起一份。
   */
  superseded: boolean
  /** superseded 时为 null；否则是当前代退出后该做什么。 */
  decision: ChildExitDecision | null
}>

export function resolveChildExit(input: {
  code: number | null
  signal: string | null
  /** 这个子进程**自己**的启动时刻（不是共享变量）。 */
  startedAt: number
  now: number
  /** 这个子进程是不是被我们自己杀的。 */
  intentional: boolean
  isCurrent: boolean
  /** 本次会话已自动拉起几次。 */
  attempts: number
}): ChildExitResolution {
  const facts: ChildExitFacts = {
    code: input.code,
    signal: input.signal,
    uptimeMs: input.now - input.startedAt,
    intentional: input.intentional
  }
  const logFields = { ...childExitLogFields(facts), ...(input.isCurrent ? {} : { superseded: true }) }
  if (!input.isCurrent) return { logFields, superseded: true, decision: null }
  return { logFields, superseded: false, decision: decideChildExit(facts, input.attempts) }
}
