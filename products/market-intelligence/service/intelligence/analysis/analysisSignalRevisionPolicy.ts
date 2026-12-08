/**
 * 「数据被修订 → 允许再跑一次分析」的判据（用户 2026-12-08 拍板 A 方案）。
 *
 * 真实案例（2026-12-07 早）：ETF 规则在 12-04 这个交易日已经跑过一次（账本键
 * `etf-flows:etf-flow-anomaly:btc:2026-12-04`）。今早 T+1 补报把同一交易日的数从 4.8 亿改成
 * 10.6 亿，规则再次命中、通知照发，但分析被判「同一天重复」，一条新行都没有——读者看到
 * 「有新数据」却没有任何解读。
 *
 * 三条边界，写在这里不许别处再判一次：
 *
 * 1. **只判「值变了多少」**：拿本次信号的 `values` 与账本上一行的 `evidence.values` 逐键比，
 *    任一键的相对变化（绝对值）达到阈值就判修订。方向反转、档位变化这类语义判断不在这里。
 * 2. **覆盖数不是读数**：`coveredDays` / `requiredDays` 只说明窗口够不够，它们变了不代表数据
 *    被修订（两天前那次真机：窗口从 3 天补到 5 天，值一个字没改）。
 * 3. **这个阈值和触发阈值不是一件事**（`stablecoinTriggerPolicy` 那组 −0.5% / −1.5%）：那组决定
 *    「叫不叫分析」，这组只决定「同一天的数被改了，值不值得再跑一次」。两组数各改各的。
 */

export type SignalRevisionPolicy = Readonly<{
  version: string
  /** 任一读数相对变化达到它就判修订（绝对值比，0.2 = 20%）。 */
  minimumRelativeChange: number
  /**
   * 同一天最多几次修订：一次。第二次修订仍要过阈值，但它不再是「数被改了」而是「又改了」，
   * 让读者一天收到三条几乎一样的解读，比不报更糟。
   */
  maximumRevisionsPerDay: number
  /** 覆盖率数字：变了也不算修订。 */
  excludedValueKeys: readonly string[]
}>

export const signalRevisionPolicy: SignalRevisionPolicy = Object.freeze({
  version: 'signalRevisionPolicy.v1',
  minimumRelativeChange: 0.2,
  maximumRevisionsPerDay: 1,
  excludedValueKeys: Object.freeze(['coveredDays', 'requiredDays'])
})

/** 相对变化的浮点容差：`0.5 → 0.6` 在二进制里是 0.19999999999999996，不加它会漏掉门槛线。 */
const FLOAT_EPSILON = 1e-9

export type SignalRevisionChange = Readonly<{ key: string; previous: number; current: number; relativeChange: number }>

export type SignalRevisionDecision =
  | Readonly<{ revision: false }>
  /** 判修订：带上变化最大的那一键，正文那句「从 X 修到 Y」就用它。 */
  | Readonly<{ revision: true; change: SignalRevisionChange }>

/**
 * 本次读数相对账本上一行算不算「数据修订」。
 *
 * 缺任意一边、或该键不是有限数：**不判修订**（读不到不等于被改了）。读数只增不减的键在这里
 * 不做方向判断——只比绝对值。
 */
export function decideSignalRevision(input: Readonly<{
  /** 账本上一行的 `evidence.values`；没有上一行就不判。 */
  previousValues: Readonly<Record<string, number>> | undefined
  /** 本次信号的 `values`。 */
  currentValues: Readonly<Record<string, number>>
}>): SignalRevisionDecision {
  const previousValues = input.previousValues
  if (previousValues === undefined) return { revision: false }
  let largest: SignalRevisionChange | undefined
  for (const [key, current] of Object.entries(input.currentValues)) {
    if (signalRevisionPolicy.excludedValueKeys.includes(key)) continue
    if (typeof current !== 'number' || !Number.isFinite(current)) continue
    const previous = previousValues[key]
    if (typeof previous !== 'number' || !Number.isFinite(previous)) continue
    // 上一版是 0：相对变化没有分母。绝对值变了就算修订（0 → 4.8 亿是实打实的新读数）。
    const relativeChange = previous === 0 ? (current === 0 ? 0 : Number.POSITIVE_INFINITY) : Math.abs(current - previous) / Math.abs(previous)
    // 浮点容差：「0.5 → 0.6」算出来是 0.19999999999999996，直接比会漏掉「正好 20%」这一档。
    // 容差只影响门槛线上那一点，不影响判定方向（1e-9 远小于任何真实读数差）。
    if (relativeChange + FLOAT_EPSILON < signalRevisionPolicy.minimumRelativeChange) continue
    if (largest === undefined || relativeChange > largest.relativeChange) largest = { key, previous, current, relativeChange }
  }
  return largest === undefined ? { revision: false } : { revision: true, change: largest }
}
