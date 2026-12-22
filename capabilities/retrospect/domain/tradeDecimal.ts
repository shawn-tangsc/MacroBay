/**
 * 交易重建用的稳定 id 与十进制除法辅助（B3-1）。
 * 金额加总一律走 `money.ts`；这里只补稳定哈希与均价/按量分摊所需的除法。
 */
import { createHash } from 'node:crypto'

export function digest(parts: readonly (string | null)[]): string {
  return createHash('sha256').update(parts.map((part) => part ?? '').join('|')).digest('hex').slice(0, 20)
}

export function divideDecimal(numerator: string, denominator: string): string {
  const scale = 12
  const [nWhole, nFrac = ''] = numerator.split('.')
  const [dWhole, dFrac = ''] = denominator.split('.')
  const n = BigInt(`${nWhole}${nFrac}`) * 10n ** BigInt(dFrac.length)
  const d = BigInt(`${dWhole}${dFrac}`) * 10n ** BigInt(nFrac.length)
  if (d === 0n) throw new RangeError('divide by zero')
  const value = (n * 10n ** BigInt(scale)) / d
  const text = value.toString().padStart(scale + 1, '0')
  const whole = text.slice(0, -scale)
  const fraction = text.slice(-scale).replace(/0+$/u, '')
  return fraction === '' ? whole : `${whole}.${fraction}`
}

