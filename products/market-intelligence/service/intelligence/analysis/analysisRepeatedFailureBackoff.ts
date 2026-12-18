import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'

/**
 * 同一条**故事**连续失败 → 只停它自己，而且**停得有个头**（用户 2026-12-08）。
 *
 * 现场两件事，正好是旧判据的两个毛病：
 *
 * 1. **按信号退避把好故事连坐**：`signal.news-sentiment.strong-story` 这个 key 下面挂着所有新闻。
 *    12-07 三条证据有问题的故事把 key 打到退避，之后**任何**高强度新闻都不再入队——一条坏证据
 *    关掉了整条舆情分析。
 * 2. **只有「一次成功」能解除**：自动路径被停、读者又不会去手点，于是**永远解不开**。这不是
 *    「刷得少一点」，是死结。
 *
 * 所以判据改成两步：
 * - **按故事判**（`triggerKey` + `eventGroupId`；新闻一条故事一个组，别的模块一天一个组）：
 *    同一故事连续 3 次终态失败才停，别的故事不受牵连；
 * - **时间衰减**：停 30 分钟；到点允许**一次**试探运行；成功即清零，再失败冷却翻倍（上限 6 小时）。
 *    任何时刻都存在一条成功路径，不存在永久封死。
 *
 * 读者手动点不走这条路（手动是人的决定，不是定时器）。
 */
const FAILED_STATUSES: ReadonlySet<string> = new Set(['failed', 'invalid-output', 'cancelled'])

export const repeatedFailureBackoffPolicy = Object.freeze({
  /** 连续几次终态失败才停。 */
  consecutiveFailures: 3,
  /** 第一次冷却时长；之后每多失败一次翻倍。 */
  baseCooldownMs: 30 * 60 * 1_000,
  /** 冷却上限：再坏的故事也每 6 小时拿到一次试探机会。 */
  maximumCooldownMs: 6 * 60 * 60 * 1_000
})

/** 账本上的具名原因（读者可见文案在 derivatives 包内 i18n 的 triggerStatus.reasons 里同键）。 */
export const REPEATED_FAILURE_BACKOFF_REASON = 'signal-repeated-failure-backoff'

export type RepeatedFailureBackoffDecision =
  | Readonly<{ state: 'allow' }>
  /**
   * `cooldownUntil` 是**下一次允许试探**的时刻：账本与日志都读它，读者问「为什么这条不跑」
   * 时能指到一个时间，而不是一句「它坏了」。
   */
  | Readonly<{ state: 'backoff'; consecutiveFailures: number; cooldownUntil: string; storyKey: string | undefined }>

export function repeatedFailureBackoffOf(
  runs: readonly Pick<AnalysisRun, 'triggerKey' | 'eventGroupId' | 'status' | 'queuedAt'>[],
  input: Readonly<{ triggerKey: string; eventGroupId: string; now: string; storyKey?: string }>
): RepeatedFailureBackoffDecision {
  const now = Date.parse(input.now)
  const recent = runs
    .filter(run => run.triggerKey === input.triggerKey && run.eventGroupId === input.eventGroupId)
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))
  let consecutiveFailures = 0
  for (const run of recent) {
    if (!FAILED_STATUSES.has(run.status)) break
    consecutiveFailures += 1
  }
  if (consecutiveFailures < repeatedFailureBackoffPolicy.consecutiveFailures) return { state: 'allow' }
  const lastFailedAt = Date.parse(recent[0]!.queuedAt)
  // 时间读不出来就放行：宁可多跑一次，也不拿一个读不出的时间把故事永久锁死（那是这次的病根）。
  if (!Number.isFinite(lastFailedAt) || !Number.isFinite(now)) return { state: 'allow' }
  const doublings = Math.min(consecutiveFailures - repeatedFailureBackoffPolicy.consecutiveFailures, 10)
  const cooldown = Math.min(
    repeatedFailureBackoffPolicy.maximumCooldownMs,
    repeatedFailureBackoffPolicy.baseCooldownMs * 2 ** doublings
  )
  const cooldownUntil = new Date(lastFailedAt + cooldown).toISOString()
  // 冷却结束 → 允许一次试探运行：试探成功会把连续失败清零，失败则连续数 +1、冷却自动翻倍。
  if (now >= Date.parse(cooldownUntil)) return { state: 'allow' }
  return { state: 'backoff', consecutiveFailures, cooldownUntil, storyKey: input.storyKey }
}
