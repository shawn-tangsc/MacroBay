/**
 * 资金面「平静日」的判据（用户 2026-12-08 定：平静日压短）。
 *
 * 触发改成「数据一到就分析」之后，大部分日子数据只是小幅波动。若每天都输出五段，读者一天会看到
 * 两条「今天没什么变化」的长文。所以：**平静日只给一句结论 + 一个观察点 + 芯片**（短版），
 * 有明显变化才展开五问。
 *
 * 三个判断放在这里，一条都不许挪进 prompt 或正文：
 *
 * 1. **比例只在这里算**。快照给的是美元金额（`change-1d-usd` 等），判「安静」要的是它与总供给的比。
 *    让模型自己除，它会算错、而且正文里的百分比就没有出处——现有校验只认快照里有的百分数。
 * 2. **缺一个事实就按「非平静」走完整版**。宁可多说，也不许因为读不到 7 日就假装今天很平静：
 *    「没有变化」与「不知道有没有变化」是两件事，混了就是骗读者。
 * 3. **这组数与触发阈值不是同一件事**（`stable24hTriggerPolicy` 那组 −0.5% / −1.5% 决定
 *    「叫不叫分析」）。这里管的是「叫来了以后要不要展开」。两组数**不许合并**：合并那天，
 *    改触发阈值会顺手改掉版面。
 */

export type CapitalQuietDayPolicy = Readonly<{
  version: string
  /**
   * 噪音带：1 日变化与总供给之比低于它，算「没怎么动」。
   *
   * 0.3% 来自 400 天实测的 |1 日变化| p90（0.29%）——即「十天才有一天超过」的量级。
   */
  quietOneDayRatio: number
  /** 7 日变化与总供给之比低于它，算「这一周也没往哪走」。 */
  quietSevenDayRatio: number
}>

export const capitalQuietDayPolicy: CapitalQuietDayPolicy = Object.freeze({
  version: 'capitalQuietDayPolicy.v1',
  quietOneDayRatio: 0.003,
  quietSevenDayRatio: 0.01
})

/** 判据要的那三个事实：总供给作分母，1 日与 7 日各一个分子。 */
export type CapitalQuietDayDecision =
  | Readonly<{ state: 'quiet'; oneDayRatio: number; sevenDayRatio: number }>
  | Readonly<{ state: 'active'; reason: 'one-day' | 'seven-day'; oneDayRatio: number; sevenDayRatio: number }>
  /** 缺事实或分母不可用：**不是平静**，走完整版（缺哪个由 `missing` 说清，供日志用）。 */
  | Readonly<{ state: 'undecidable'; missing: 'current-usd' | 'change-1d-usd' | 'change-7d-usd' | 'non-positive-base' }>

type Fact = Readonly<{ metric: string; value: unknown }>

function numberFact(facts: readonly Fact[], metric: string): number | undefined {
  const fact = facts.find(candidate => candidate.metric === metric)
  if (fact === undefined) return undefined
  const value = typeof fact.value === 'number' ? fact.value : Number(fact.value)
  return Number.isFinite(value) ? value : undefined
}

/**
 * 今天算不算平静日。
 *
 * 纯函数：没有 IO、没有当前时刻——输入就是本次快照里那几条事实，输出是可复算的结论。
 * 两个比例都是「与总供给之比」的**无量纲数**（不是百分数），比较时也用无量纲阈值。
 */
export function decideCapitalQuietDay(facts: readonly Fact[]): CapitalQuietDayDecision {
  const currentUsd = numberFact(facts, 'current-usd')
  const change1dUsd = numberFact(facts, 'change-1d-usd')
  const change7dUsd = numberFact(facts, 'change-7d-usd')
  if (currentUsd === undefined) return { state: 'undecidable', missing: 'current-usd' }
  if (change1dUsd === undefined) return { state: 'undecidable', missing: 'change-1d-usd' }
  if (change7dUsd === undefined) return { state: 'undecidable', missing: 'change-7d-usd' }
  // 分母为 0 或负数：比例没有意义，按「判不出」处理，绝不拿它当 0 变化。
  if (currentUsd <= 0) return { state: 'undecidable', missing: 'non-positive-base' }
  const oneDayRatio = Math.abs(change1dUsd) / currentUsd
  const sevenDayRatio = Math.abs(change7dUsd) / currentUsd
  const oneDayQuiet = oneDayRatio < capitalQuietDayPolicy.quietOneDayRatio
  const sevenDayQuiet = sevenDayRatio < capitalQuietDayPolicy.quietSevenDayRatio
  if (oneDayQuiet && sevenDayQuiet) return { state: 'quiet', oneDayRatio, sevenDayRatio }
  // 哪条腿先把今天叫成「不平静」：日志与用例都靠它区分，不合成一个布尔。
  return { state: 'active', reason: oneDayQuiet ? 'seven-day' : 'one-day', oneDayRatio, sevenDayRatio }
}
