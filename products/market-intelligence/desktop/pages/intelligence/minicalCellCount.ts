import { isDecisionEventMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarTierVisibility'
import { tierOfMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'
import { marketStructureEventKeys, marketStructurePriorityOf } from './macroIndicatorDrawerModel'

/**
 * **月格一格算几条、露哪几条**（用户 2026-12-01 定稿，Chief 转达）。
 *
 * 名字位的**优先级从高到低**：一级指标（含决议类事件）→ 节日 → 结构日 → 二级指标。
 * 按这个顺序**依次填格子**，填满为止（行数上限由格高给），其余进「当天 N 条」。
 *
 * 几条不能动的口径：
 * - 「节日」是格子顶部那块日期级名字块（固定两行、排在事件名字之前），由组件按原结构画，
 *   不在这张填充表里重复占位——它本来就在最上面；
 * - 结构日**一行一个**（用户 2026-12-01 否掉了「用 · 挤成一行」：截图里被截成
 *   「四巫日 · 指数季度调整 · 纳…」，很难看），与普通事件行同一行高、同一省略规则，
 *   按优先级排序（四巫日 → 季度调整 → 年度重排 → …）；每条占一行，装不下的就不再显示；
 * - 结构日名字**不计入「当天 N 条」**（规则日程不是发布）：那天只有规则日程时数字是 0，不出 `+3`；
 *   因此装不下而被省掉的结构日**也不进那个数字**——完整清单在当日列表「市场结构日 · N 条」里；
 * - 结构日名字是否允许由 30 天窗决定（`hasStructureMark` 同一个判据），所以入参是
 *   `structureNameAllowed`，这里不自己再算一遍日期；
 * - 三级、未分级、未映射**永不进名字位**，只进数字。
 *
 * 判据抽成一处的原因：组件与用例必须断言同一条填充规则，不许两处各写一遍。
 */
export type CellSlot<T> =
  | Readonly<{ kind: 'event'; item: T }>
  /** 一条结构日，单独占一行（渲染时不带状态点与国别）。 */
  | Readonly<{ kind: 'structure'; item: T }>

export function cellCountParts<T extends Readonly<{ metricKey: string }>>(
  items: readonly T[],
  maximumVisible: number,
  structureNameAllowed: boolean
): Readonly<{ slots: readonly CellSlot<T>[]; visible: readonly T[]; structure: readonly T[]; hidden: number }> {
  const maximum = Math.max(0, maximumVisible)
  const structure = byPriority(items.filter((item) => marketStructureEventKeys.includes(item.metricKey)))
  const countable = items.filter((item) => !marketStructureEventKeys.includes(item.metricKey))
  const tierOne = countable.filter((item) => tierOfMetricKey(item.metricKey) === 1 || isDecisionEventMetricKey(item.metricKey))
  const tierTwo = countable.filter((item) => tierOfMetricKey(item.metricKey) === 2)

  const slots: CellSlot<T>[] = []
  /** 已占住的行数：**结构日也占行**（一行一个），否则它们会把后面的二级挤成「白送的行」。 */
  let rows = 0
  const shown: T[] = []
  // ① 一级指标（含决议类）：一级先把行占满时，结构与二级都让位——不许反过来盖住数据。
  for (const item of tierOne) {
    if (rows >= maximum) break
    slots.push({ kind: 'event', item })
    shown.push(item)
    rows += 1
  }
  // ② 结构日：一行一个、按优先级排；30 天窗外连名字都不出（只剩左缘）。
  const structureShown: T[] = []
  if (structureNameAllowed) {
    for (const item of structure) {
      if (rows >= maximum) break
      slots.push({ kind: 'structure', item })
      structureShown.push(item)
      rows += 1
    }
  }
  // ③ 二级指标：回到名字位，但排在最后，填到不行为止。
  for (const item of tierTwo) {
    if (rows >= maximum) break
    slots.push({ kind: 'event', item })
    shown.push(item)
    rows += 1
  }
  return {
    slots,
    visible: shown,
    structure: structureShown,
    /**
     * 数字 = **当天总条数（不含规则日程）− 已显示条数**。三级与未分级的行永远不露名，
     * 但它们仍是「当天有几条」的组成，所以这里数的是 `countable`，不是「露名候选」。
     * 结构日不进这个数——没显示出来的那几条同样不进，它们只出现在当日列表那一组里。
     */
    hidden: countable.length - shown.length
  }
}

/**
 * **同一天的多条结构日按固定优先级排好**（Chief 2026-12-01）：12-18 那三条都是 00:00Z，
 * 顺序由写入与码序决定，不按重要性——直接连着写会得到「纳指年度重排 · 指数季度调整 · 四巫日」。
 * 顺序表在 `marketStructureNamePriority` 一处，这里只按它排；表里没有的码排到最后（不会发生，
 * 但比「随手取第一条」可解释）。
 */
function byPriority<T extends Readonly<{ metricKey: string }>>(items: readonly T[]): readonly T[] {
  return [...items].sort((left, right) =>
    marketStructurePriorityOf(left.metricKey) - marketStructurePriorityOf(right.metricKey))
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
