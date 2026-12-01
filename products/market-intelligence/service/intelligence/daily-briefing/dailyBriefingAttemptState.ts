/**
 * 一次生成尝试读成什么状态 / 什么失败原因。
 *
 * 从 `dailyBriefingHistory.ts` 抽出来：那个文件已经顶到 500 行（新文件上限）。这两件事彼此相关、
 * 且只有一个读者——历史投影把尝试记录折叠成行上那两个字段。
 */
export type AttemptState = 'failed' | 'running' | 'cancelled'

export function attemptStateOf(attempt: Readonly<{ state: string; failureCode?: string }>): AttemptState {
  if (attempt.state === 'running') return 'running'
  return attempt.failureCode === 'cancelled' ? 'cancelled' : 'failed'
}

/**
 * 横幅要说的「为什么没生成出来」：尝试记录里那个**原始**原因码。
 *
 * `cancelled` 不算失败原因——它已经有自己的说法（读者自己取消），写成失败会指错人。
 * 没有记录、或记录里没有码时返回 `undefined`（＝不知道原因），绝不编一个。
 */
export function attemptFailureCodeOf(
  attempt: Readonly<{ state: string; failureCode?: string }> | undefined
): string | undefined {
  if (attempt === undefined || attempt.state === 'succeeded') return undefined
  return attempt.failureCode === undefined || attempt.failureCode === 'cancelled' ? undefined : attempt.failureCode
}
