import type { MacroIndicatorCardFact, MacroIndicatorCardKey } from '@capabilities/event-watch/browser'
import { MACRO_INDICATOR_GROUPS } from '@capabilities/event-watch/browser'

/**
 * 卡片期次闸（架构师 2026-11-25 裁定）：**四格同期，凑不齐就整卡退回上一个完整期**。
 *
 * 一格里那个数来自三条腿（官方发布行、官方序列、标准表补值），三条腿到得有先后。四格各挑
 * 「自己最新有值那一期」，就会出现「年率 10 月、月率 9 月」——读者看到的是一个**从未存在过**的
 * 组合。跨源写不成事务，所以判据只能放在读侧这一处，看板、抽屉、时钟环都从这条读数取。
 *
 * 判据（只此一处，别处不许再判期次）：
 * 1. **每格的期次**：有值就是有值那期；已解释缺值（无此数据 / 未提供）就用那条缺值记录的期次——
 *    它是对**那一期**的事实，不是混期。没有期次的格子不参与（这次读还不完整，闸门不许猜）；
 * 2. 取四格都落地了的最新一期；四格本来同期就不出计划；
 * 3. 否则整组换到那一期，**落后那几格从标准表那一期补值**；
 * 4. **一期都凑不齐就不出计划**：宁可原样显示，也不造一个看起来齐整的期——那会把错藏起来。
 *
 * **边界（已知，不改实现）**：四格同期只在「标准表那一路这一次读得到」时成立。它读不到时，
 * 三条腿只到两条，闸门按第 4 条原样不出计划——此时看板、抽屉、时钟环各自显示自己那一路的结果，
 * **不保证三处同期一致**。这不是 bug：把「读不到」如实留在界面上，比替它凑一个齐整的组合诚实；
 * 要三处一致，先修那一路的读。
 *
 * 这里只**算计划**，不造事实：值、发布时刻、出处由读服务用它自己那一处既有约定填
 * （出处映射在源名守卫的锚点里，只有那一处）。
 */
export type MacroIndicatorPeriodValue = Readonly<{
  period: string
  value: number
  releasedAt: string
  providerId: string
}>

export type MacroIndicatorCardPeriodPlan = Readonly<{
  /** 这一组要换到的那一期。 */
  period: string
  /** 四格里还不在这一期、也没在这一期有已解释缺值的那些码：它们的值从标准表那一期取。 */
  fills: readonly MacroIndicatorCardKey[]
}>

/** 某一格在某一期算不算「落地了」；落地方式决定要不要补这一格。 */
type CellCoverage = 'held' | 'explained' | 'standard' | 'none'

export function planMacroIndicatorCardPeriods(input: Readonly<{
  facts: readonly MacroIndicatorCardFact[]
  /** 标准表的逐期读数：每个码按新到旧。闸门只用它**补**落后那一格，不从这里挑期次。 */
  ladder: ReadonlyMap<string, readonly MacroIndicatorPeriodValue[]>
}>): readonly MacroIndicatorCardPeriodPlan[] {
  const byKey = new Map(input.facts.map((fact) => [fact.metricKey, fact]))
  const plans: MacroIndicatorCardPeriodPlan[] = []
  for (const group of MACRO_INDICATOR_GROUPS) {
    const keys = group.rows.map((row) => row.metricKey)
    const cells = keys.map((key) => byKey.get(key))
    if (cells.some((cell) => cell === undefined)) continue
    const period = cardPeriodOf(keys, cells as MacroIndicatorCardFact[], input.ladder)
    if (period === undefined) continue
    const fills = (cells as MacroIndicatorCardFact[]).filter((cell) =>
      coverageAt(cell, period, input.ladder.get(cell.metricKey) ?? []) === 'standard')
    // 四格本来就在这一期：没有要补的格子，出个空计划只是噪音。
    if (fills.length === 0) continue
    plans.push(Object.freeze({ period, fills: Object.freeze(fills.map((cell) => cell.metricKey)) }))
  }
  return plans
}

/** 四格都落地了的最新一期；凑不齐返回 `undefined`（= 不动）。 */
function cardPeriodOf(
  keys: readonly string[],
  cells: readonly MacroIndicatorCardFact[],
  ladder: ReadonlyMap<string, readonly MacroIndicatorPeriodValue[]>
): string | undefined {
  const candidates = new Set<string>()
  for (const cell of cells) {
    const held = heldPeriod(cell)
    if (held !== undefined) candidates.add(held)
  }
  for (const period of [...candidates].sort().reverse()) {
    if (keys.every((key, index) => coverageAt(cells[index]!, period, ladder.get(key) ?? []) !== 'none')) return period
  }
  return undefined
}

/** 这一格自己落在哪一期：有值那期，或已解释缺值那期。 */
function heldPeriod(fact: MacroIndicatorCardFact): string | undefined {
  if (fact.state === 'provided' && fact.value !== undefined) return fact.period
  return fact.gap?.missing?.period
}

function coverageAt(
  fact: MacroIndicatorCardFact,
  period: string,
  ladder: readonly MacroIndicatorPeriodValue[]
): CellCoverage {
  if (fact.state === 'provided' && fact.value !== undefined && fact.period === period) return 'held'
  // 已解释的缺值只在**它自己那一期**算数：拿 10 月的「无此数据」去圆 9 月的空，是另一种混期。
  if (fact.gap?.missing?.period === period) return 'explained'
  return ladder.some((entry) => entry.period === period) ? 'standard' : 'none'
}
