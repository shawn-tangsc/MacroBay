import type {
  InstrumentPriceAtInput,
  InstrumentPriceAtReading,
  LiveInstrumentPriceInput,
  LiveInstrumentPriceReading
} from '@capabilities/shared-contracts'

import type { CryptoSpotPriceLeg } from '../market-candles/cryptoSpotPriceReading'
import type { UsEquityPriceLeg } from '../market-candles/usEquityPriceReading'

/**
 * market-watch 的同源价两条腿（辰龙 §2.7）的公开读口。
 *
 * 统一入口与分发归 `event-trade`（B1b）；本模块只把 `priceBasis` 的校验与结果形状钉在
 * `shared-contracts` 契约上。未接线返回 `not-wired`，不返回 undefined 让调用方猜。
 */
export type InstrumentPriceLegs = Readonly<{
  usEquity?: UsEquityPriceLeg
  cryptoSpot?: CryptoSpotPriceLeg
}>

let configuredLegs: InstrumentPriceLegs | undefined

export function configureInstrumentPriceReads(input: InstrumentPriceLegs | undefined): void {
  configuredLegs = input === undefined
    ? undefined
    : Object.freeze({
      ...(input.usEquity === undefined ? {} : { usEquity: input.usEquity }),
      ...(input.cryptoSpot === undefined ? {} : { cryptoSpot: input.cryptoSpot })
    })
}

const failNotWired = Object.freeze({ ok: false as const, reason: 'not-wired' as const })

export async function readUsEquityPriceAt(input: InstrumentPriceAtInput): Promise<InstrumentPriceAtReading> {
  const leg = configuredLegs?.usEquity
  if (leg === undefined) return failNotWired
  return leg.readAt(input)
}

export async function readUsEquityLivePrice(input: LiveInstrumentPriceInput): Promise<LiveInstrumentPriceReading> {
  const leg = configuredLegs?.usEquity
  if (leg === undefined) return failNotWired
  return leg.readLive(input)
}

export async function readCryptoSpotPriceAt(input: InstrumentPriceAtInput): Promise<InstrumentPriceAtReading> {
  const leg = configuredLegs?.cryptoSpot
  if (leg === undefined) return failNotWired
  return leg.readAt(input)
}

export async function readCryptoSpotLivePrice(input: LiveInstrumentPriceInput): Promise<LiveInstrumentPriceReading> {
  const leg = configuredLegs?.cryptoSpot
  if (leg === undefined) return failNotWired
  return leg.readLive(input)
}
