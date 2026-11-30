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
