/**
 * 百分比数字串（不含 `%` 与符号）：用户 2026-12-25 定「至少保留小数点后 5 位」。
 *
 * 源值更精细时保留到源精度（按数值最短十进制表示的小数位，指数写法折算），不因 5 位截断丢精度；
 * 上限 12 位防浮点尾数。调用方负责加 `+` / `−`（或 `-`）与 `%`。
 */
function decimalPlacesOf(value: number): number {
  const text = String(value)
  const exponent = /e-(\d+)$/u.exec(text)
  if (exponent !== null) {
    const mantissa = text.slice(0, text.indexOf('e'))
    const fraction = mantissa.includes('.') ? mantissa.split('.')[1]!.length : 0
    return Math.min(12, fraction + Number(exponent[1]))
  }
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : Math.min(12, text.length - dot - 1)
}

export function percentDigitsAtLeastFive(value: number): string {
  const absolute = Math.abs(value)
  return absolute.toFixed(Math.max(5, decimalPlacesOf(absolute)))
}
