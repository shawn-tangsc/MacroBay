/**
 * 交易所快照解析的通用小工具：只做十进制字符串的严格解析/归一与零判断。
 * 缺字段/非数字一律 null（不补 0）；交易所名与字段名只在各自适配器里出现。
 */
import { addMoney, isMoney, normalizeMoney, type Money } from '../../domain/money'
import type { InstrumentMeta } from '../../contracts/exchangeDefinition'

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

/** 毫秒时间戳（数字或数字字符串）→ ISO UTC；非法返回 null，不猜当前时刻。 */
export function isoOfMs(value: unknown): string | null {
  const ms = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

/** 由标的元数据查该所原生符号（可按市场类型区分同名的现货/永续符号）。 */
export function instrumentOf(
  instruments: readonly InstrumentMeta[],
  nativeInstrumentId: string,
  marketKind?: 'spot' | 'derivative'
): InstrumentMeta | undefined {
  return instruments.find((item) => item.nativeInstrumentId === nativeInstrumentId
    && (marketKind === undefined || item.marketKind === marketKind))
}

export function instrumentKey(exchangeId: string, nativeInstrumentId: string): string {
  return `${exchangeId}:${nativeInstrumentId}`
}
