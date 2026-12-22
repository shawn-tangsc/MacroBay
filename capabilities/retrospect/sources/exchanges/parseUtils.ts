/**
 * 交易所快照解析的通用小工具：只做十进制字符串的严格解析/归一与零判断。
 * 缺字段/非数字一律 null（不补 0）；交易所名与字段名只在各自适配器里出现。
 */
import { addMoney, isMoney, normalizeMoney, type Money } from '../../domain/money'

export function moneyOf(value: unknown): Money | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '' || !isMoney(trimmed)) return null
  try {
    return normalizeMoney(trimmed)
  } catch {
    return null
  }
}

export function absMoney(value: Money): Money {
  return value.startsWith('-') ? normalizeMoney(value.slice(1)) : value
}

export function isZeroMoney(value: Money | null): boolean {
  return value !== null && normalizeMoney(value) === '0'
}

export function addNullable(left: Money | null, right: Money | null): Money | null {
  if (left === null || right === null) return null
  try {
    return addMoney(left, right)
  } catch {
    return null
  }
}

export function subtractNullable(left: Money | null, right: Money | null): Money | null {
  if (left === null || right === null) return null
  try {
    return addMoney(left, right.startsWith('-') ? right.slice(1) : `-${right}`)
  } catch {
    return null
  }
}
