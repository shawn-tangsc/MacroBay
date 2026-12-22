/**
 * 叠线窗口的**唯一**算法（用户 2026-12-13）：图例、卡底那句、图上第一个点都从这里取。
 *
 * - 窗口 = 恐惧贪婪那 30 个日点（卡的运行窗口，起点由数据给）；
 * - **共同首日** = 窗口里两条线都有值的最早一天；图上的 100 就是这一天；
 * - **末日** = 两条线在窗口里都有的最后一天（= 图例的「截至」）。不是恐惧贪婪序列的最后一天：
 *   恐惧贪婪多出 VIX 那几天时，卡底那句写「同期」就不能把只属于一条线的那几天算进价格区间
 *   （用户/Chief 2026-12-13 真机：价格末日 12-13、图例 asOf 12-10，同一句话两个末日）。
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
  // 共同日：两条线在这一天都有值。基点与末点都取共同日，价格那句的「同期」才成立。
  const shared = days.filter(day => vixSet.has(day))
  const baseDay = shared[0]
  if (baseDay === undefined || shared.length < 2) return undefined
  return Object.freeze({ baseDay, endDay: shared[shared.length - 1]! })
}
