/**
 * 事件交易 · 同源价统一入口（辰龙技术契约 §2.7.1 / §9.1）。
 *
 * 三条腿分别归 market-watch（币现货、美股）与 derivatives（币永续标记价）；
 * 这里按 `priceBasis.market` 分发、校验结果身份、统一失败码。未接线 / 失败都具名，不回 undefined。
 * 依赖只经统一端口 `ports.readPorts` 注入（`configureEventTradeRuntime`），不跨包 import 实现。
 */
import type {
  CryptoPerpPriceBasis,
  InstrumentPriceAtInput,
  InstrumentPriceAtReading,
  LiveInstrumentPriceInput,
  LiveInstrumentPriceReading,
  PriceBasis
} from '@capabilities/shared-contracts'
import { usEquityInstrumentOf } from '@capabilities/market-watch'

export type MarketWatchPriceReadPort = Readonly<{
  readCryptoSpotPriceAt?: (input: InstrumentPriceAtInput) => Promise<InstrumentPriceAtReading>
  readCryptoSpotLivePrice?: (input: LiveInstrumentPriceInput) => Promise<LiveInstrumentPriceReading>
  readUsEquityPriceAt?: (input: InstrumentPriceAtInput) => Promise<InstrumentPriceAtReading>
  readUsEquityLivePrice?: (input: LiveInstrumentPriceInput) => Promise<LiveInstrumentPriceReading>
}>

export type DerivativesMarkPriceReadPort = Readonly<{
  readPerpMarkPriceAt?: (input: Readonly<{ priceBasis: CryptoPerpPriceBasis; at: string; toleranceMs?: number }>) => Promise<InstrumentPriceAtReading>
  readPerpMarkPrice?: (input: Readonly<{ priceBasis: CryptoPerpPriceBasis }>) => Promise<LiveInstrumentPriceReading>
}>

export type EventTradePriceReadLegs = Readonly<{
  marketWatch?: MarketWatchPriceReadPort
  derivatives?: DerivativesMarkPriceReadPort
}>

let configuredLegs: EventTradePriceReadLegs | undefined

export function configureInstrumentPriceReads(legs: EventTradePriceReadLegs | undefined): void {
  configuredLegs = legs === undefined
    ? undefined
    : Object.freeze({
      ...(legs.marketWatch === undefined ? {} : { marketWatch: legs.marketWatch }),
      ...(legs.derivatives === undefined ? {} : { derivatives: legs.derivatives })
    })
}

const notWired = Object.freeze({ ok: false as const, reason: 'not-wired' as const })
const unsupported = Object.freeze({ ok: false as const, reason: 'instrument-unsupported' as const })
const providerUnavailable = Object.freeze({ ok: false as const, reason: 'provider-unavailable' as const })

/** priceBasis 身份自校验：字段互相矛盾（换源/换所/换价种）一律拒，不发给腿。 */
export function priceBasisProblem(basis: PriceBasis): boolean {
  if (basis.market === 'crypto-spot') {
    const symbol = basis.instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT'
    return basis.sourceId !== 'binance-spot-market' || basis.venue !== 'binance-spot' || basis.symbol !== symbol || basis.quoteCurrency !== 'USDT'
  }
  if (basis.market === 'crypto-perp') {
    const symbol = basis.instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT'
    return basis.sourceId !== 'binance-futures-positioning' || basis.venue !== 'binance-usdm-futures' || basis.symbol !== symbol
      || basis.quoteCurrency !== 'USDT' || basis.priceKind !== 'mark-price'
  }
  const entry = usEquityInstrumentOf(basis.instrument)
  if (entry === undefined) return true
  const venue = entry.exchange === 'NYSE Arca' ? 'nyse-arca' : 'nasdaq'
  return basis.sourceId !== 'twelve-data-market' || basis.venue !== venue || basis.symbol !== basis.instrument || basis.quoteCurrency !== 'USD'
}

function identityMatches(basis: PriceBasis, reading: Readonly<{ sourceId: string; symbol: string; priceBasis: PriceBasis }>): boolean {
  return reading.sourceId === basis.sourceId && reading.symbol === basis.symbol
    && reading.priceBasis.market === basis.market && reading.priceBasis.symbol === basis.symbol
}

export async function readInstrumentPriceAt(input: InstrumentPriceAtInput): Promise<InstrumentPriceAtReading> {
  const basis = input.priceBasis
  if (priceBasisProblem(basis)) return unsupported
  let reading: InstrumentPriceAtReading
  if (basis.market === 'crypto-spot') {
    const leg = configuredLegs?.marketWatch?.readCryptoSpotPriceAt
    if (leg === undefined) return notWired
    try { reading = await leg(input) } catch { return providerUnavailable }
  } else if (basis.market === 'crypto-perp') {
    const leg = configuredLegs?.derivatives?.readPerpMarkPriceAt
    if (leg === undefined) return notWired
    try {
      reading = await leg({
        priceBasis: basis,
        at: input.at,
        ...(input.toleranceMs === undefined ? {} : { toleranceMs: input.toleranceMs })
      })
    } catch { return providerUnavailable }
  } else {
    const leg = configuredLegs?.marketWatch?.readUsEquityPriceAt
    if (leg === undefined) return notWired
    try { reading = await leg(input) } catch { return providerUnavailable }
  }
  if (reading.ok && !identityMatches(basis, reading)) return unsupported
  return reading
}

export async function readLiveInstrumentPrice(input: LiveInstrumentPriceInput): Promise<LiveInstrumentPriceReading> {
  const basis = input.priceBasis
  if (priceBasisProblem(basis)) return unsupported
  let reading: LiveInstrumentPriceReading
  if (basis.market === 'crypto-spot') {
    const leg = configuredLegs?.marketWatch?.readCryptoSpotLivePrice
    if (leg === undefined) return notWired
    try { reading = await leg(input) } catch { return providerUnavailable }
  } else if (basis.market === 'crypto-perp') {
    const leg = configuredLegs?.derivatives?.readPerpMarkPrice
    if (leg === undefined) return notWired
    try { reading = await leg({ priceBasis: basis }) } catch { return providerUnavailable }
  } else {
    const leg = configuredLegs?.marketWatch?.readUsEquityLivePrice
    if (leg === undefined) return notWired
    try { reading = await leg(input) } catch { return providerUnavailable }
  }
  if (reading.ok && !identityMatches(basis, reading)) return unsupported
  return reading
}
