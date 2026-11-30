import { filterVisibleByTier } from '../../../service/intelligence/macro-calendar/marketCalendarTierVisibility'
import { marketStructureEventKeys } from './macroIndicatorDrawerModel'

/**
 * **月格一格算几条、露哪几条**（Chief 2026-11-30）：规则日程（四巫日、指数调整）只出角标，
 * **不进名字位、也不进「当天 N 条」**——12-18 那天只有三条规则日程、没有发布，读者却看到 `+3`，
 * 会以为那天还有三条数据。抽成一处，组件与用例共用同一个判据（不许两处各写一遍）。
 */
export function cellCountParts<T extends Readonly<{ metricKey: string }>>(
  items: readonly T[],
  maximumVisible: number
): Readonly<{ visible: readonly T[]; hidden: number }> {
  const countable = items.filter((item) => !marketStructureEventKeys.includes(item.metricKey))
  const tiered = filterVisibleByTier(countable.map((item) => ({ metricKey: item.metricKey, item })), { maximumVisible })
  return { visible: tiered.visible, hidden: tiered.hiddenTotal }
}


/**
 * **这一格要不要画结构日左缘**（用户 2026-11-30，界面设计定稿）：判据两件——
 * ① 这一格确实有规则日程（事件码在那份映射里）；② `|day − today| ≤ 30`，更远的不提前标。
 *
 * 半日市/休市那件事走的是**来源给的 day_notes 红框**，与这里完全独立：黑五那天两者同时出现，
 * 谁也不能顶掉谁（删掉结构日行只该让左缘消失，红框照旧）。
 */
export function hasStructureMark<T extends Readonly<{ metricKey: string }>>(
  items: readonly T[],
  day: string,
  today: string,
  horizonDays = 30
): boolean {
  const distance = Math.abs(Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`))
  if (!(distance <= horizonDays * 86_400_000)) return false
  return items.some((item) => marketStructureEventKeys.includes(item.metricKey))
}
