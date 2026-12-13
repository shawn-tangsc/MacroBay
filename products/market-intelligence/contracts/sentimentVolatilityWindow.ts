/**
 * 叠线窗口的**唯一**算法（用户 2026-12-13）：图例、卡底那句、图上第一个点都从这里取。
 *
 * - 窗口 = 恐惧贪婪那 30 个日点（卡的运行窗口，起点由数据给）；
 * - **共同首日** = 窗口里两条线都有值的最早一天；图上的 100 就是这一天；
 * - 末日 = 恐惧贪婪窗口的最后一天（不是 VIX 的，也不是今天）。
 *
 * 图、图例、价格那半句谁都不许自己再算一遍——两处各算一次就是「图例说 22.91、卡底说 18.46」。
 */
export type VolatilityWindow = Readonly<{ baseDay: string; endDay: string }>

export function volatilityWindowOf(
  fearGreedDays: readonly string[],
  vixDays: readonly string[]
): VolatilityWindow | undefined {
  const days = [...new Set(fearGreedDays)].sort()
  if (days.length < 2) return undefined
  const vixSet = new Set(vixDays)
  const baseDay = days.find(day => vixSet.has(day))
  if (baseDay === undefined) return undefined
  const windowDays = days.filter(day => day >= baseDay)
  if (windowDays.length < 2) return undefined
  return Object.freeze({ baseDay, endDay: windowDays[windowDays.length - 1]! })
}
