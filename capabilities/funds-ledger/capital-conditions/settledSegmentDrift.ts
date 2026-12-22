/**
 * 已结算那段序列，这一轮被改动了多少——**只用于记账，不进闸门、不挡写库**。
 *
 * 2026-12-02 那次：源端把整段历史换了一份文件，31 天里 29 天不同，11-01…11-27 每天稳定差
 * 0.79~0.85B；下一轮又换回来。卡片因此在两轮之间翻值，而日志里一个字都没有，只能事后从
 * state 文件的快照历史倒推。这个函数就是那一行的依据：同样的两份 payload 回放，能一眼看出
 * 「这一轮读到的是另一版整文件」。
 *
 * 三条边界写死在这里：
 *
 * - **只比已结算日**。入参是 `dailyFlows`（解析层只放完整 UTC 日）；今日盘中那格是
 *   `todayTotalUsd`，**不在这个列表里**，也不许被塞进来——它每轮都在变，一比较就天天「重述」。
 * - **只输出事实**，不判好坏、不返回「要不要写」。要不要挡是闸门的事，而 2026-12-02 架构师
 *   已裁过：闸不加（旧版会连续出现两轮，两轮一致反而会把错的正式确立）。
 * - **阈值只在这一个 policy 里**。`epsilonRatio` 是「单日相对差超过多少才算改过」。
 */
export const settledSegmentDriftPolicy = Object.freeze({
  version: 'miCapitalSettledSegmentDriftPolicy.v1',
  /**
   * 单日相对差超过这个比例才算「改过」。
   *
   * 取 0：这份 payload 是**整文件重建**，内容相同必然逐位相同，任何差异都是真差异。
   * 留这个字段不是为了现在编一个噪声门限，而是将来源端改成增量更新、或换成带进位精度的
   * 接口时，门限有地方放——那时改这一个数即可，调用方不用动。
   */
  epsilonRatio: 0,
  /** 最近这么多天属于「正常修订窗口」：改动落在里面不算重述。 */
  recentDays: 3,
  /** 改动发生在窗口之外的天数达到这个数，才判 `restated`。 */
  minimumChangedBeforeDays: 2
})

/** 一天：交易日与那天的总供给。与 `dailyFlows` 的行同形，只取这两格。 */
export type SettledDayRow = Readonly<{ tradingDate: string; totalUsd: number }>

export type SettledSegmentDriftPolicy = Readonly<{
  version: string
  epsilonRatio: number
  recentDays: number
  minimumChangedBeforeDays: number
}>

export type SettledSegmentDrift = Readonly<{
  /** `coherent`＝与上一份读到的数一致；`restated`＝源端把已结算的那段改写过了。 */
  outcome: 'coherent' | 'restated'
  /** 两份都能读到的已结算日数。 */
  comparedDays: number
  /** 其中相对差超过 `epsilonRatio` 的天数。 */
  changedDays: number
  /** 单日最大相对差（0 表示没有变化）。 */
  maxDayDeltaRatio: number
  /** 改动发生在「最近 `recentDays` 天之外」的天数。 */
  changedBeforeDays: number
}>

const tradingDatePattern = /^\d{4}-\d{2}-\d{2}$/

/**
 * 比较两份已结算序列。
 *
 * 排序按日期而不是按数组下标：调用方给的顺序没有承诺（解析层按日期升序，但回放数据来自
 * 快照文件），按位置比较会把「少了一天」读成「从那天起全变了」。
 */
export function settledSegmentDrift(
  previous: readonly SettledDayRow[],
  next: readonly SettledDayRow[],
  policy: SettledSegmentDriftPolicy = settledSegmentDriftPolicy
): SettledSegmentDrift {
  const before = new Map<string, number>()
  for (const row of previous) {
    if (isSettledDayRow(row)) before.set(row.tradingDate, row.totalUsd)
  }
  const compared: SettledDayRow[] = []
  for (const row of next) {
    if (!isSettledDayRow(row)) continue
    if (!before.has(row.tradingDate)) continue
    compared.push(row)
  }
  // 最近 recentDays 天是「正常修订窗口」：它们变了不算重述。
  const newestFirst = [...compared].sort((left, right) => right.tradingDate.localeCompare(left.tradingDate))
  const recent = new Set(newestFirst.slice(0, Math.max(0, policy.recentDays)).map((row) => row.tradingDate))

  let changedDays = 0
  let changedBeforeDays = 0
  let maxDayDeltaRatio = 0
  for (const row of compared) {
    const previousTotal = before.get(row.tradingDate) as number
    const ratio = dayDeltaRatio(previousTotal, row.totalUsd)
    if (ratio <= policy.epsilonRatio) continue
    changedDays += 1
    if (ratio > maxDayDeltaRatio) maxDayDeltaRatio = ratio
    if (!recent.has(row.tradingDate)) changedBeforeDays += 1
  }

  return Object.freeze({
    outcome: changedBeforeDays >= policy.minimumChangedBeforeDays ? 'restated' as const : 'coherent' as const,
    comparedDays: compared.length,
    changedDays,
    maxDayDeltaRatio,
    changedBeforeDays
  })
}

/**
 * 单日相对差。前值非正时无法算比例：数值相同算 0，不同算 1（「整格换了」），
 * 不返回 `Infinity`——那会让日志里出现一个没法读也没法比的数。
 */
function dayDeltaRatio(previousTotal: number, nextTotal: number): number {
  if (previousTotal > 0) return Math.abs(nextTotal - previousTotal) / previousTotal
  return nextTotal === previousTotal ? 0 : 1
}

function isSettledDayRow(value: SettledDayRow): boolean {
  return typeof value?.tradingDate === 'string' && tradingDatePattern.test(value.tradingDate) &&
    typeof value.totalUsd === 'number' && Number.isFinite(value.totalUsd)
}

/**
 * 一行日志：这一轮读到的是「同一版」还是「被整段改写过的另一版」。
 *
 * 固定成分：`outcome` + 四个计数。比例用**万分比**（`maxDayDeltaBps`）打印：日志里
 * `0.0027` 与 `0.27%` 谁都可能读错一位，`bps=27` 只有一个读法。
 */
export function settledSegmentDriftLogLine(drift: SettledSegmentDrift): string {
  const bps = Math.round(drift.maxDayDeltaRatio * 10_000)
  return `drift=${drift.outcome} compared=${drift.comparedDays} changed=${drift.changedDays} before=${drift.changedBeforeDays} maxDayDeltaBps=${bps}`
}
