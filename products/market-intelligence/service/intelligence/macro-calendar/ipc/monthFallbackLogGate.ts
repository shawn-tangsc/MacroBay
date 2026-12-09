/**
 * `macro-calendar.month-read-fallback` 的**记录闸门**（Chief 2026-12-10）。
 *
 * 2026-12-09 18:52 那次：8 分钟里同一个事件记了 6117 条（≈12 次/秒），日志被噪音淹没，
 * 真正的判据被埋在里面。节奏由渲染循环决定，可读性不该跟着它走。
 *
 * 规则：**同一个月的回落，一分钟最多记一条**；被挡下的条数攒着，下一条落地时一并写出
 * `suppressed`。挡的只是日志，不是回落本身——回落该发生照常发生。
 *
 * 为什么按「月」分桶：同一时刻两个月的读会交替出现（卡片一次读两个月），
 * 只做一个全局桶会把其中一个月的信号整段吞掉。
 */
export const monthFallbackLogIntervalMs = 60_000

export type MonthFallbackLogGate = Readonly<{
  /**
   * 这一次要不要记。`true` 时给出应写进日志的 `suppressed`（上一次记完到现在被挡下的条数）；
   * `false` 表示这一条不记（计数加一）。
   */
  admit: (month: string) => Readonly<{ log: true; suppressed: number }> | Readonly<{ log: false }>
}>

export function createMonthFallbackLogGate(input: Readonly<{ now?: () => number; intervalMs?: number }> = {}): MonthFallbackLogGate {
  const now = input.now ?? Date.now
  const intervalMs = input.intervalMs ?? monthFallbackLogIntervalMs
  const buckets = new Map<string, Readonly<{ at: number; suppressed: number }>>()
  return {
    admit(month) {
      const at = now()
      const bucket = buckets.get(month)
      if (bucket === undefined) {
        buckets.set(month, { at, suppressed: 0 })
        return { log: true, suppressed: 0 }
      }
      if (at - bucket.at < intervalMs) {
        buckets.set(month, { at: bucket.at, suppressed: bucket.suppressed + 1 })
        return { log: false }
      }
      buckets.set(month, { at, suppressed: 0 })
      return { log: true, suppressed: bucket.suppressed }
    }
  }
}
