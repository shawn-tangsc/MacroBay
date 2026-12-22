/**
 * 标的与合约数量归一（技术设计 §3.4 / §4.3）：元数据缺失不猜、不折算；换算按十进制字符串。
 */
import { multiplyMoney, type Money } from './money'
import type { InstrumentMeta } from '../contracts/exchangeDefinition'

/** 合约张数 × 合约面值 = 基础资产数量；面值缺失/非法返回 null（标 instrument-metadata-unavailable）。 */
export function convertContractsToBaseQuantity(
  quantity: Money,
  contractSize: Money | null
): Money | null {
  if (contractSize === null) return null
  try {
    return multiplyMoney(quantity, contractSize)
  } catch {
    return null
  }
}

/** 按原生符号在元数据里找一条；找不到返回 null（不猜、不合并）。 */
export function findInstrumentMeta(
  metadata: readonly InstrumentMeta[],
  exchangeId: string,
  nativeInstrumentId: string,
  marketKind: InstrumentMeta['marketKind']
): InstrumentMeta | null {
  return metadata.find((item) =>
    item.exchangeId === exchangeId
    && item.nativeInstrumentId === nativeInstrumentId
    && item.marketKind === marketKind) ?? null
}
