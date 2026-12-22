/**
 * 金额/数量十进制字符串工具（技术设计 §4）：一律 `Money = string`，不经 JS number。
 *
 * 纯函数、只做精确十进制运算：输入必须是严格十进制字符串，非法输入直接抛错，
 * 不悄悄当 0（缺数由调用方用 `null` + 原因表达，不在这里补）。
 */

export type Money = string

const DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?$/u

type ParsedDecimal = Readonly<{ value: bigint; scale: number }>

function parseMoney(value: string): ParsedDecimal {
  if (!DECIMAL_PATTERN.test(value)) {
    throw new RangeError(`不是合法的十进制金额字符串：${JSON.stringify(value)}`)
  }
  const negative = value.startsWith('-')
  const unsigned = negative ? value.slice(1) : value
  const [whole, fraction = ''] = unsigned.split('.')
  const digits = BigInt(`${whole}${fraction}`)
  return { value: negative ? -digits : digits, scale: fraction.length }
}

function formatDecimal(value: bigint, scale: number): Money {
  const negative = value < 0n
  const digits = negative ? -value : value
  const text = digits.toString().padStart(scale + 1, '0')
  const whole = scale === 0 ? text : text.slice(0, -scale)
  const fraction = scale === 0 ? '' : text.slice(-scale)
  const trimmedFraction = fraction.replace(/0+$/u, '')
  const body = trimmedFraction === '' ? whole : `${whole}.${trimmedFraction}`
  return negative && digits !== 0n ? `-${body}` : body
}

function align(left: ParsedDecimal, right: ParsedDecimal): readonly [bigint, bigint, number] {
  const scale = Math.max(left.scale, right.scale)
  return [
    left.value * 10n ** BigInt(scale - left.scale),
    right.value * 10n ** BigInt(scale - right.scale),
    scale
  ]
}

/** 是否为合法十进制金额字符串。 */
export function isMoney(value: string): boolean {
  return DECIMAL_PATTERN.test(value)
}

/** 规范化：去前导零与小数尾零，负零归一为 `0`。 */
export function normalizeMoney(value: Money): Money {
  const parsed = parseMoney(value)
  return formatDecimal(parsed.value, parsed.scale)
}

export function addMoney(left: Money, right: Money): Money {
  const [a, b, scale] = align(parseMoney(left), parseMoney(right))
  return formatDecimal(a + b, scale)
}

export function subtractMoney(left: Money, right: Money): Money {
  return addMoney(left, negateMoney(right))
}

export function negateMoney(value: Money): Money {
  const parsed = parseMoney(value)
  return formatDecimal(-parsed.value, parsed.scale)
}

export function multiplyMoney(left: Money, right: Money): Money {
  const a = parseMoney(left)
  const b = parseMoney(right)
  return formatDecimal(a.value * b.value, a.scale + b.scale)
}

export function compareMoney(left: Money, right: Money): -1 | 0 | 1 {
  const [a, b] = align(parseMoney(left), parseMoney(right))
  if (a === b) return 0
  return a < b ? -1 : 1
}
