/**
 * 殿详情里百分数的显示口径（用户 2026-12-12）：**只处理百分数，四舍五入到 2 位**。
 *
 * 这是「展示用截断」，不是改模型结论：存储与原文一个字不动，只在这一层、只在这里做一次。
 * 规则边界：
 * - **只动 `%` 数字**：价格（3,690.44544）、收盘（45,705）、上沿（51,104.4）这类一律不碰；
 * - 没有 `%` 的数字原样保留；
 * - 负号统一用减号 `−`（U+2212），跟表格里的涨跌数同形。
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

/**
 * 正文里的百分数：把 `0.24413494%` 这类**小数超过两位**的印成两位，其余原样。
 * 只匹配 `数字%`，不动别的数字；负号统一成 `−`。
 */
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
