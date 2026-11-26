/**
 * 卡片上一个值的**显示精度**：全仓只有这一处四舍五入。
 *
 * 为什么放在契约层：服务侧「借备源预期」要在出标记前比对两个实际值，比的就是**卡片显示出来的那个
 * 字符串**（用户 2026-11 拍板、Chief 2026-11-27 落地）。各写一个 `toFixed(1)` 会在 .x5 边界上和
 * 卡片显示分叉：同一个值卡片显示 3.3、比对算成 3.2，标记就悄悄不出现了，还查不出原因。
 *
 * `kind` 来自卡片分组表（`MACRO_INDICATOR_GROUPS` 每行的 `kind`），不是来源单位：
 * 人数类（`change`）取整带正负号 + `K`；年率与失业率（`yoy` / `rate`）不带正号；
 * 月率与时薪（`mom`）带正负号。三种都是**一位小数**。
 */
export type MacroIndicatorCardValueKind = 'yoy' | 'mom' | 'rate' | 'change'

/** 值：人数类带号（+165K），年率与失业率不带正号，月率与时薪带正负号。 */
export function formatIndicatorCardValue(value: number, kind: MacroIndicatorCardValueKind): string {
  if (kind === 'change') return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(Math.round(value))}K`
  const size = Math.abs(value).toFixed(1)
  if (kind === 'yoy' || kind === 'rate') return `${value < 0 ? '−' : ''}${size}%`
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${size}%`
}

/**
 * 「符合预期」的容差：卡片那一格与「偏离预期」的通知**必须同一个判据**。
 *
 * 用户 2026-11 报过这一类：卡片显示「符合预期」，通知却说「偏离」——同一个 0.0175 的差，
 * 一处按显示精度抹平、一处没抹。容差只有这一处，卡片与通知都读它：
 * 百分比 0.05pp、人数 0.5K（与卡片显示的一位小数同一档）。
 */
export const macroIndicatorDeviationPolicy = Object.freeze({
  percentPoints: 0.05,
  thousands: 0.5
} as const)

export type MacroIndicatorDeviation = Readonly<{
  /** `inline` = 按显示精度就是「符合预期」，不出偏离、也不发通知。 */
  direction: 'above' | 'below' | 'inline'
  /** |实际 − 预期|；方向另给，这个数永远非负。 */
  amount: number
}>

/** 实际值与预期的偏离：**唯一一处**判定方向与容差（卡片那一格、通知事实都走它）。 */
export function macroIndicatorDeviation(
  actual: number,
  consensus: number,
  kind: MacroIndicatorCardValueKind
): MacroIndicatorDeviation {
  const amount = Math.abs(actual - consensus)
  const tolerance = kind === 'change' ? macroIndicatorDeviationPolicy.thousands : macroIndicatorDeviationPolicy.percentPoints
  if (amount <= tolerance) return Object.freeze({ direction: 'inline' as const, amount })
  return Object.freeze({ direction: actual > consensus ? 'above' as const : 'below' as const, amount })
}

/**
 * 偏离量：百分比按**百分点**写（`+0.1pp`）、人数按 `±K`；`0` 写 `0.0pp` 且不带符号（它表示「正好」）。
 *
 * 与 `macroIndicatorDeviation` 同一档精度：卡片上那一格与通知里那句「偏离多少」必须是同一个数。
 */
export function formatIndicatorCardDeviation(difference: number, kind: MacroIndicatorCardValueKind): string {
  if (kind === 'change') {
    return `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${Math.abs(Math.round(difference))}K`
  }
  return `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${Math.abs(difference).toFixed(1)}pp`
}
