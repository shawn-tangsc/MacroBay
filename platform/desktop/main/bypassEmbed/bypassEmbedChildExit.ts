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
