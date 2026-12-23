/**
 * 午马界面数字显示格式（B2-19，界面设计 2026-12-24 定稿）：
 * - 唯一共享 formatter；只改展示文本，不改变契约字符串、存储或计算/合计；
 * - 纯十进制字符串运算（BigInt、半入舍入），不经 JS number、不用指数；
 * - 千分位 `,`、小数点 `.`（两语一致）；不写负零；缺失值由调用方显示「不可用」+ 原因，不交给这里。
 */

type Parts = Readonly<{ negative: boolean; whole: string; fraction: string }>

const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?$/u

function parse(value: string): Parts | null {
  const match = DECIMAL_PATTERN.exec(value.trim())
  if (match === null) return null
  const whole = match[2]!.replace(/^0+(?=\d)/u, '')
  return { negative: match[1] === '-', whole, fraction: match[3] ?? '' }
}

function absScale(parts: Parts): Readonly<{ value: bigint; scale: number }> {
  return { value: BigInt(`${parts.whole}${parts.fraction}`), scale: parts.fraction.length }
}

function isZero(parts: Parts): boolean {
  return absScale(parts).value === 0n
}

/** 与给定绝对值阈值比较（仅用于显示档位判断，不经 float）。 */
function atLeastAbs(parts: Parts, threshold: string): boolean {
  const left = absScale(parts)
  const right = parse(threshold)!
  const rightScale = right.fraction.length
  const scale = Math.max(left.scale, rightScale)
  const leftValue = left.value * 10n ** BigInt(scale - left.scale)
  const rightValue = BigInt(`${right.whole}${right.fraction}`) * 10n ** BigInt(scale - rightScale)
  return leftValue >= rightValue
}

function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',')
}

function trimFraction(fraction: string): string {
  return fraction.replace(/0+$/u, '')
}

function fixed(parts: Parts, decimals: number): Readonly<{ whole: string; fraction: string }> {
  const { value, scale } = absScale(parts)
  if (scale <= decimals) {
    return {
      whole: parts.whole,
      fraction: parts.fraction.padEnd(decimals, '0')
    }
  }
  const divisor = 10n ** BigInt(scale - decimals)
  let quotient = value / divisor
  const remainder = value % divisor
  if (remainder * 2n >= divisor) quotient += 1n
  const text = quotient.toString().padStart(decimals + 1, '0')
  return decimals === 0
    ? { whole: text, fraction: '' }
    : { whole: text.slice(0, -decimals) || '0', fraction: text.slice(-decimals) }
}

function significant(parts: Parts, digits: number): Readonly<{ whole: string; fraction: string }> {
  const combined = `${parts.whole}${parts.fraction}`
  let firstNonZero = -1
  for (let index = 0; index < combined.length; index += 1) {
    if (combined[index] !== '0') { firstNonZero = index; break }
  }
  if (firstNonZero === -1) return { whole: '0', fraction: '' }
  const cut = firstNonZero + digits
  const wholeLength = parts.whole.length
  if (cut >= combined.length) {
    return { whole: parts.whole, fraction: trimFraction(parts.fraction) }
  }
  const decimals = Math.max(0, cut - wholeLength)
  return fixed(parts, decimals)
}

function render(
  parts: Parts,
  result: Readonly<{ whole: string; fraction: string }>,
  keepTrailingZeros: boolean
): string {
  if (isZero(parts)) return keepTrailingZeros ? '0.00' : '0'
  const fraction = keepTrailingZeros ? result.fraction : trimFraction(result.fraction)
  const whole = groupThousands(result.whole.replace(/^0+(?=\d)/u, '') || '0')
  const body = fraction === '' ? whole : `${whole}.${fraction}`
  return parts.negative ? `-${body}` : body
}

export function formatMoney(value: string): string {
  const parts = parse(value)
  if (parts === null) return value
  if (isZero(parts)) return '0.00'
  if (atLeastAbs(parts, '0.01')) return render(parts, fixed(parts, 2), true)
  return render(parts, significant(parts, 4), false)
}

export function formatQuantity(value: string): string {
  const parts = parse(value)
  if (parts === null) return value
  if (isZero(parts)) return '0'
  // 按定稿示例：绝对值 <1 用 4 位有效数字（0.012345→0.01235），≥1 最多 4 位小数。
  if (atLeastAbs(parts, '1')) return render(parts, fixed(parts, 4), false)
  return render(parts, significant(parts, 4), false)
}

export function formatPrice(value: string): string {
  const parts = parse(value)
  if (parts === null) return value
  if (isZero(parts)) return '0'
  if (atLeastAbs(parts, '1')) return render(parts, fixed(parts, 2), false)
  return render(parts, significant(parts, 6), false)
}

export function formatPercent(value: string): string {
  const parts = parse(value)
  if (parts === null) return value
  if (isZero(parts)) return '0%'
  return `${render(parts, significant(parts, 4), false)}%`
}

export function formatMultiple(value: string): string {
  const parts = parse(value)
  if (parts === null) return value
  if (isZero(parts)) return '0×'
  return `${render(parts, fixed(parts, 2), false)}×`
}

export function formatCount(value: string): string {
  const parts = parse(value)
  if (parts === null) return value
  if (isZero(parts)) return '0'
  if (parts.fraction.replace(/0+$/u, '') === '') {
    return `${parts.negative ? '-' : ''}${groupThousands(parts.whole)}`
  }
  return formatQuantity(value)
}

export function formatAssetAmount(amount: string, asset: string): string {
  const formatted = asset === 'USDT' ? formatMoney(amount) : formatQuantity(amount)
  return asset === '' ? formatted : `${formatted} ${asset}`
}
