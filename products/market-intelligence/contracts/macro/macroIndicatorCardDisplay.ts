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
