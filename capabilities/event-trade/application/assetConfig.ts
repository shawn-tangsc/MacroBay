/**
 * 事件交易 · 品种配置解析与 priceBasis 冻结（辰龙技术契约 §2.7.2 / §9.1）。
 *
 * 一笔建议全程只用同一个 priceBasis：币按读者配置（现货 / 永续，缺省现货），
 * 美股按 market-watch 的闭集名单与交易所映射到同一份 priceBasis。
 */
import type { PriceBasis, UsEquitySymbol } from '@capabilities/shared-contracts'
import { usEquityInstrumentOf, usEquitySymbols } from '@capabilities/market-watch'

import {
  DEFAULT_EVENT_TRADE_ASSET_CONFIG,
  normalizeEventTradeAssetConfig,
  type CryptoInstrument,
  type EventTradeAssetConfig,
  type EventTradeInstrument
} from '../contracts/assetConfig'

export function cryptoPriceBasis(instrument: CryptoInstrument, venue: 'spot' | 'perp'): PriceBasis {
  const symbol = instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT'
  if (venue === 'perp') {
    return Object.freeze({
      market: 'crypto-perp',
      instrument,
      sourceId: 'binance-futures-positioning',
      venue: 'binance-usdm-futures',
      symbol,
      quoteCurrency: 'USDT',
      priceKind: 'mark-price'
    })
  }
  return Object.freeze({
    market: 'crypto-spot',
    instrument,
    sourceId: 'binance-spot-market',
    venue: 'binance-spot',
    symbol,
    quoteCurrency: 'USDT'
  })
}

export function usEquityPriceBasis(symbol: UsEquitySymbol): PriceBasis | undefined {
  const entry = usEquityInstrumentOf(symbol)
  if (entry === undefined) return undefined
  return Object.freeze({
    market: 'us-equity',
    instrument: entry.symbol,
    sourceId: 'twelve-data-market',
    venue: entry.exchange === 'NYSE Arca' ? 'nyse-arca' : 'nasdaq',
    symbol: entry.symbol,
    quoteCurrency: 'USD'
  })
}

/** 按品种配置解析一只标的冻结时的 priceBasis；不在闭集里回 undefined（池外不是「没数据」）。 */
export function priceBasisFor(
  instrument: EventTradeInstrument,
  rawConfig: unknown = DEFAULT_EVENT_TRADE_ASSET_CONFIG
): PriceBasis | undefined {
  const config: EventTradeAssetConfig = normalizeEventTradeAssetConfig(rawConfig)
  if (instrument === 'btc' || instrument === 'eth') {
    return cryptoPriceBasis(instrument, config.crypto[instrument])
  }
  return usEquityPriceBasis(instrument)
}

export function eligibleInstruments(rawConfig: unknown = DEFAULT_EVENT_TRADE_ASSET_CONFIG): readonly EventTradeInstrument[] {
  normalizeEventTradeAssetConfig(rawConfig)
  return Object.freeze(['btc', 'eth', ...usEquitySymbols])
}
