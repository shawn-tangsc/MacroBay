/**
 * 事件交易 · 品种配置契约（辰龙技术契约 §9.1 / D2）。
 *
 * 币：BTC / ETH 现货或永续二选一，缺省现货，与酉鸡（market-open）共用同一份配置；
 * 美股池名单只读 market-watch 的 `usEquityUniverse`，这里不复制代码表。
 */
import type { UsEquitySymbol } from '@capabilities/shared-contracts'

export type CryptoAssetVenue = 'spot' | 'perp'
export type CryptoInstrument = 'btc' | 'eth'
export type EventTradeInstrument = CryptoInstrument | UsEquitySymbol

export type EventTradeAssetConfig = Readonly<{
  crypto: Readonly<Record<CryptoInstrument, CryptoAssetVenue>>
}>

export const DEFAULT_EVENT_TRADE_ASSET_CONFIG: EventTradeAssetConfig = Object.freeze({
  crypto: Object.freeze({ btc: 'spot', eth: 'spot' })
})

/** 读配置时的形状归一：值不在闭集里一律退回缺省现货，不抛、不造新档。 */
export function normalizeEventTradeAssetConfig(raw: unknown): EventTradeAssetConfig {
  const crypto = (raw !== null && typeof raw === 'object' ? (raw as { crypto?: unknown }).crypto : undefined)
  const pick = (value: unknown): CryptoAssetVenue => (value === 'perp' ? 'perp' : 'spot')
  const record = crypto !== null && typeof crypto === 'object' ? (crypto as Record<string, unknown>) : {}
  return Object.freeze({
    crypto: Object.freeze({ btc: pick(record.btc), eth: pick(record.eth) })
  })
}
