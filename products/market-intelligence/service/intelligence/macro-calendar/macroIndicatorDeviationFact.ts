import type { MacroIndicatorCardFact, MacroIndicatorCardKey } from '@capabilities/event-watch/browser'
import {
  formatIndicatorCardDeviation, formatIndicatorCardValue, macroIndicatorDeviation
} from '@capabilities/event-watch/browser'
import { macroIndicatorCardRowKind } from '@capabilities/event-watch/browser'
import { tierOfMetricKey } from '@capabilities/event-watch/browser'

/**
 * **「这一格偏离预期」的事实**（用户 2026-11 定，Chief 2026-11-27 分派）：
 * 只产出一条可复用的读数，**不发通知、不拼句子、不算格式**。
 *
 * 为什么单独一个模块：通知（应用内 + 频道）、专门分析、以后别的消费方都要「哪一格、哪一期、
 * 实际多少、预期多少、方向、偏离多少」这同一组事实。写进通知那一侧，第二个消费方就会再算一遍，
 * 而「算」里包含两处最容易分叉的东西——**方向与容差**（`macroIndicatorDeviation`）和
 * **显示精度**（`formatIndicatorCardValue` / `formatIndicatorCardDeviation`），两者都只有一处实现。
 *
 * 四条边界的写法（都钉着用例）：
 * 1. **只出「偏离」**：`inline`（按显示精度就是「符合预期」）不产出——卡片上写「符合预期」，
 *    通知里就不该说「偏离」，否则同一个数两处打架；
 * 2. **四样缺一不出**：没有值、没有期次、没有预期、没有量纲，任何一样缺了都产不出可复用的读数
 *    （编一个等于替来源说话）；
 * 3. **分级是事实不是策略**：`tier` 原样带出（1/2/3，未分级不带这个字段），谁要「只要一级指标」
 *    由消费方筛——把筛选写进来，第二个消费方就得多一份名单；
 * 4. **数字与显示串都带**：`amount` 是显示精度取整后的偏离量（百分点或 K），
 *    `amountDisplay` 是那一格的字面串（`+0.1pp`）——通知侧直接印，**不许再四舍五入一次**。
 */
export type MacroIndicatorDeviationFact = Readonly<{
  metricKey: MacroIndicatorCardKey
  /** 指标分级（19 号表）：1 是一级。未分级＝不带这个字段，不是 0。 */
  tier?: 1 | 2 | 3
  period: string
  /** 这一次落地是哪一刻发布（卡上「刚发布 N 天」那只脚）；没有就不带，不编。 */
  releasedAt?: string
  /** 实际值的显示串（与卡片同一处格式化）。 */
  actual: string
  /** 预期的显示串（同上）。 */
  consensus: string
  /** 预期是哪一刻观测到的（出处的另一半；来源名在 `source`）。 */
  consensusAsOf: string
  /** `above` = 高于预期，`below` = 低于预期。`inline` 不会出现在事实里（第一条边界）。 */
  direction: 'above' | 'below'
  /** |实际 − 预期|，按显示精度取整（百分比一位小数、人数取整）。 */
  amount: number
  /** `amount` 的单位：百分比是百分点（pp），人数是千（K）。 */
  amountUnit: 'pp' | 'K'
  /** 带符号的偏离量字面串（`+0.1pp` / `−5K`）：通知里直接印这个。 */
  amountDisplay: string
  /** 值/预期的来源（`MacroIndicatorCardFact['source']` 的枚举值）；不知道就不带。 */
  source?: MacroIndicatorCardFact['source']
}>

/** 一行事实里这一格偏离预期时的那条读数；不出偏离（或四样缺一）时返回 `undefined`。 */
export function macroIndicatorDeviationFactOf(fact: MacroIndicatorCardFact): MacroIndicatorDeviationFact | undefined {
  if (fact.state !== 'provided' || fact.value === undefined) return undefined
  if (fact.period === undefined || fact.consensus === undefined) return undefined
  const kind = macroIndicatorCardRowKind(fact.metricKey)
  if (kind === undefined) return undefined
  const deviation = macroIndicatorDeviation(fact.value, fact.consensus.value, kind)
  // 「符合预期」不是偏离：卡片这么写，通知就不能反着说。
  if (deviation.direction === 'inline') return undefined
  const tier = tierOfMetricKey(fact.metricKey)
  return Object.freeze({
    metricKey: fact.metricKey,
    ...(tier === undefined ? {} : { tier }),
    period: fact.period,
    ...(fact.releasedAt === undefined ? {} : { releasedAt: fact.releasedAt }),
    actual: formatIndicatorCardValue(fact.value, kind),
    consensus: formatIndicatorCardValue(fact.consensus.value, kind),
    consensusAsOf: fact.consensus.asOf,
    direction: deviation.direction,
    // 显示精度取整后的数：与 `amountDisplay` 同一个数，机器侧读它、人侧印那个。
    amount: Number(deviation.amount.toFixed(1)),
    amountUnit: kind === 'change' ? 'K' : 'pp',
    amountDisplay: formatIndicatorCardDeviation(
      deviation.direction === 'above' ? deviation.amount : -deviation.amount, kind),
    ...(fact.source === undefined ? {} : { source: fact.source })
  })
}

/** 一批事实里所有偏离预期的格（顺序与卡片行序一致，不重排）。 */
export function macroIndicatorDeviationFacts(
  facts: readonly MacroIndicatorCardFact[]
): readonly MacroIndicatorDeviationFact[] {
  const deviations: MacroIndicatorDeviationFact[] = []
  for (const fact of facts) {
    const deviation = macroIndicatorDeviationFactOf(fact)
    if (deviation !== undefined) deviations.push(deviation)
  }
  return Object.freeze(deviations)
}
