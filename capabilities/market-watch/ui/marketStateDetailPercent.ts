/**
 * 子鼠「市场状态」详情块的百分数显示口径（用户 2026-12-12；A4 随业务块迁入 market-watch）：
 * 只处理 `%` 数字、四舍五入到 2 位；负号统一用减号（U+2212）；价格按原值保留小数、
 * 千分位分组。展示用截断，不改模型结论与存储。
 */

/** 把一个百分数写成两位：`1.0456` → `1.05`（不带符号，调用方自己决定要不要 `−`）。 */
export function percentShort(value: number): string {
  return `${value.toFixed(2)}%`
}

/** 带符号的涨跌值：`−1.52%` / `+0.24%` / `0%`。 */
export function percentSigned(value: number): string {
  const magnitude = Math.abs(value).toFixed(2)
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${magnitude}%`
}

/** 正文里的百分数：小数超过两位的印成两位，其余原样；负号统一成 `−`。 */
export function percentInText(text: string): string {
  return text.replace(/(?<![\d.])(-?)(\d+\.\d{3,})%/g, (_match, sign: string, number: string) => {
    return `${sign === '-' ? '−' : ''}${Number(number).toFixed(2)}%`
  })
}

/** 价位：带千分位，小数位按原值保留（`45705` → `45,705`，`46182.9` → `46,182.9`）。 */
export function levelText(value: number): string {
  const [whole, fraction] = value.toString().split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}
