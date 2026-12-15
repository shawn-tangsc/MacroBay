/**
 * **日历补采的全部时长与上限**（用户 2026-12-10 批准，Chief 定稿）。
 *
 * 只在这一处定义：作业、判据、文档三边引用同一份。任何地方再写一个「6 次」「每小时」「24 小时」
 * 都是第二份口径——照旧会漂。
 *
 * 每条任务的口径都是「开始 → 间隔 → 上限 → 结束」，**先到者停**：
 *
 * | 任务 | 开始 | 间隔 | 上限 | 结束 |
 * |---|---|---|---|---|
 * | 值回补 | 发布后 10 分钟（事件型 5 分钟） | 每 1 小时 | 6 次 | 6 次用完 / 发布后 24 小时 |
 * | 共识回补 | 发布前 24 小时 | 前 12 小时每 2 小时，之后每 1 小时 | 6 + 12 次 | 发布后 10 分钟 / 次数用完 |
 * | 时间补齐 | 事件前 7 天 | 每 1 小时 | 6 次 | 入队+24h / 事件次日 00:00 / 6 次用完 |
 * | 官网补齐 | 出现「待核」 | 每 6 小时 | 4 次 | 事件后 24 小时 / 次数用完 |
 * | 发布解读 | 发布到点且值落地 | 失败 5 分钟后 | 2 次 | 出稿即停 |
 *
 * 「没有检索手段」（`no-means`）**一律不重试**，不占次数——等开关或授权，不是等下一小时。
 */
export const calendarTaskDurations = Object.freeze({
  minute: 60 * 1_000,
  hour: 60 * 60 * 1_000,
  day: 24 * 60 * 60 * 1_000
})

const { minute, hour, day } = calendarTaskDurations

export const valueBackfillDurations = Object.freeze({
  /** 经济指标：发布后 10 分钟仍无实际值才去补。 */
  indicatorStartAfterMs: 10 * minute,
  /** 央行活动 / 金融事件：发布后 5 分钟。 */
  eventStartAfterMs: 5 * minute,
  intervalMs: hour,
  maximumAttempts: 6,
  /** 从发布时刻算：先到者停。 */
  deadlineAfterMs: day
})

export const consensusBackfillDurations = Object.freeze({
  /** 发布前 24 小时开始找预期。 */
  leadMs: day,
  /**
   * 分段：前 12 小时每 2 小时（6 次），之后每 1 小时（12 次）。
   * `untilBeforeReleaseMs` 是「离发布还有多久」超过它时用这一段的间隔。
   */
  phases: Object.freeze([
    Object.freeze({ untilBeforeReleaseMs: 12 * hour, intervalMs: 2 * hour, maximumAttempts: 6 }),
    Object.freeze({ untilBeforeReleaseMs: 0, intervalMs: hour, maximumAttempts: 12 })
  ]),
  /** 发布后 10 分钟再补一次，然后停。 */
  tailAfterReleaseMs: 10 * minute
})

export const releaseTimeBackfillDurations = Object.freeze({
  /** 事件前 7 天开始（太早查到也可能改期）。 */
  leadMs: 7 * day,
  intervalMs: hour,
  maximumAttempts: 6,
  /** 入队后最多试多久；与「事件次日 00:00」取先到者。 */
  giveUpAfterEnqueueMs: day
})

export const officialSourceBackfillDurations = Object.freeze({
  intervalMs: 6 * hour,
  maximumAttempts: 4,
  /** 事件后 24 小时停（再晚补，读者已经过了那一天）。 */
  deadlineAfterEventMs: day
})

export const releaseInterpretationDurations = Object.freeze({
  /** 失败 5 分钟后重试。 */
  retryAfterFailureMs: 5 * minute,
  maximumAttempts: 2
})

/**
 * **还剩几次**（唯一的次数判据）：已尝试次数 ≥ 上限 → 0。`no-means` 不占次数，
 * 所以调用方在「没有可用手段」那条路上根本不推进 `attempts`。
 */
export function remainingAttempts(attempts: number, maximumAttempts: number): number {
  return Math.max(0, maximumAttempts - Math.max(0, attempts))
}

/**
 * **共识回补的下一次尝试时刻**（分段口径的唯一实现）：
 * 按「离发布还有多久」选这一段，再加上这一段的间隔；超过收尾时刻就不再排。
 */
export function nextConsensusAttemptAt(input: Readonly<{ releaseAtMs: number; attemptedAtMs: number;
  attempts: number }>): string | undefined {
  const { releaseAtMs, attemptedAtMs } = input
  const beforeReleaseMs = releaseAtMs - attemptedAtMs
  const phase = consensusBackfillDurations.phases.find((entry) => beforeReleaseMs > entry.untilBeforeReleaseMs)
    ?? consensusBackfillDurations.phases[consensusBackfillDurations.phases.length - 1]!
  const next = attemptedAtMs + phase.intervalMs
  // 收尾：发布后 10 分钟那一拍之后不再排；次数用完也不再排（分段各算各的上限总和）。
  const tailMs = releaseAtMs + consensusBackfillDurations.tailAfterReleaseMs
  if (next > tailMs) return undefined
  const totalMaximum = consensusBackfillDurations.phases.reduce((total, entry) => total + entry.maximumAttempts, 0) + 1
  if (input.attempts >= totalMaximum) return undefined
  return new Date(next).toISOString()
}
