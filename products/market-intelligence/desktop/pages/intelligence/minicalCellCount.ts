import { isDecisionEventMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarTierVisibility'
import { tierOfMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'
import { marketStructureEventKeys } from './macroIndicatorDrawerModel'

/**
 * **月格一格算几条、露哪几条**（Chief 2026-11-30 / 2026-12-01）。
 *
 * 名字位收谁（用户 2026-12-01 原话「在格子上像一级指标那样给我显示上去呀，这上面2级指标不要再显示了」）：
 * **一级指标 + 决议类事件 + 结构日**。二级、三级、未分级、未映射一律不进名字位，只进「当天 N 条」。
 *
 * 排列：
 * - 一级指标（与决议类）**优先占行**；
 * - 结构日占**剩下的行**，同一天**最多 1 行**（12-18 那三条只写「四巫日」，其余进当日列表那一组）；
 * - 结构日的名字**不计入「当天 N 条」**（规则日程不是发布），那天只有规则日程时数字是 `0`，
 *   格子上不许出现 `+3`；
 * - 结构日名字是否允许由 30 天窗决定（`hasStructureMark` 同一个判据），所以入参是
 *   `structureNameAllowed`，这里不自己再算一遍日期。
 *
 * 抽成一处的原因：组件与用例必须断言同一条判据，不许两处各写一遍。
 */
export function cellCountParts<T extends Readonly<{ metricKey: string }>>(
  items: readonly T[],
  maximumVisible: number,
  structureNameAllowed: boolean
): Readonly<{ visible: readonly T[]; structure: T | undefined; hidden: number }> {
  const structure = items.filter((item) => marketStructureEventKeys.includes(item.metricKey))
  const countable = items.filter((item) => !marketStructureEventKeys.includes(item.metricKey))
  const named = countable.filter((item) => nameSlotAccepts(item.metricKey))
  const maximum = Math.max(0, maximumVisible)
  const shown = named.slice(0, maximum)
  return {
    visible: shown,
    // 一级把行占满时结构日只留左缘：反过来让结构日先占行，就是「盖住一级指标」。
    structure: structureNameAllowed && shown.length < maximum ? structure[0] : undefined,
    /**
     * 数字 = **当天总条数（不含规则日程）− 已显示条数**。二级指标不再露名，但它们仍然要算进这个数，
     * 所以这里数的是 `countable`（含二级/三级/未分级），不是 `named`。
     */
    hidden: countable.length - shown.length
  }
}

/** 名字位只认：一级指标、决议类事件（议息这类没有分级但读者要靠它知道「今天有没有」）。 */
function nameSlotAccepts(metricKey: string): boolean {
  return tierOfMetricKey(metricKey) === 1 || isDecisionEventMetricKey(metricKey)
}

/**
 * **这一格要不要画结构日左缘**（用户 2026-11-30，界面设计定稿）：判据两件——
 * ① 这一格确实有规则日程（事件码在那份映射里）；② `|day − today| ≤ 30`，更远的不提前标。
 *
 * 半日市/休市那件事走的是**来源给的 day_notes 红框**，与这里完全独立：黑五那天两者同时出现，
 * 谁也不能顶掉谁（删掉结构日行只该让左缘消失，红框照旧）。
 *
 * 30 天窗同时管三处：左缘、名字位（`cellCountParts` 的 `structureNameAllowed`）、时钟环上的点。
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
