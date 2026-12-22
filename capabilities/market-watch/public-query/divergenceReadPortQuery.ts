import type { CapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import type { MarketDivergenceResult } from '../contracts/marketDivergence'
import { createPriceLegReader } from '../divergence/priceLegReading'
import {
  queryMarketDivergenceAsync,
  readSentimentLeg,
  type DivergenceLegReader
} from '../divergence/marketDivergenceQuery'

/**
 * 统一端口下的背离读口：六条腿**各自从拥有它的能力读口取**（`ports.readPorts.get`），
 * 不在 market-watch 里反向 import 其它能力包。与产品旧 `divergenceReader` 同一份形状：
 * stablecoin/etf 来自 funds-ledger、openInterest/funding 来自 derivatives、sentiment 来自
 * intelligence、price 来自本能力跨资产读口。
 */
type FundsLedgerReadPort = Readonly<{
  queryCapitalConditionsSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
}>
type DerivativesFundingPort = Readonly<{
  queryFundingRateHistory?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  queryOpenInterestHistory?: (input: Readonly<{ asOf: string; window: string }>) => Promise<unknown>
}>
type DerivativesReadPort = Readonly<{ funding?: DerivativesFundingPort }> & DerivativesFundingPort
type IntelligenceReadPort = Readonly<{
  queryNewsSentiment?: (input: Readonly<{
    asOf: string; window: '24h'; scope: 'market'; direction: 'all'; limit: number
  }>) => Promise<unknown>
}>
type OwnCrossAssetReadPort = Readonly<{
  queryCrossAssetSnapshot?: (input: Readonly<{
    range: '24h'; asOf: string; knowledgeAt: string
  }>) => Promise<unknown>
}>

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined
}

function numberAt(record: Readonly<Record<string, unknown>> | undefined, key: string): number | undefined {
  const value = record?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function stringAt(record: Readonly<Record<string, unknown>> | undefined, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function divergenceLegReaderOf(
  readPorts: CapabilityReadPortLookup,
  asOf: string
): DivergenceLegReader {
  const fundsLedger = readPorts.get<FundsLedgerReadPort>('funds-ledger')
  const derivatives = readPorts.get<DerivativesReadPort>('derivatives')
  const funding = derivatives?.funding ?? derivatives
  const intelligence = readPorts.get<IntelligenceReadPort>('intelligence')
  const own = readPorts.get<OwnCrossAssetReadPort>('market-watch')
  const readPriceLeg = createPriceLegReader(async input => (
    await own?.queryCrossAssetSnapshot?.({ ...input, knowledgeAt: input.asOf })
  ) as never)

  const capitalSnapshotOf = async (): Promise<Readonly<Record<string, unknown>> | undefined> => {
    const snapshot = recordOf(await fundsLedger?.queryCapitalConditionsSnapshot?.({ asOf }))
    return snapshot?.state === 'available' ? snapshot : undefined
  }

  return {
    stablecoin: async () => {
      const snapshot = await capitalSnapshotOf()
      const core = recordOf(snapshot?.coreStablecoins)
      const change7dPercent = numberAt(core, 'change7dPercent')
      const observedAt = stringAt(core, 'observedAt')
      return change7dPercent === undefined || observedAt === undefined
        ? undefined
        : { change7dPercent, observedAt }
    },
    etf: async () => {
      const snapshot = await capitalSnapshotOf()
      const etf = recordOf(snapshot?.etf)
      const btc = recordOf(etf?.btc)
      const rows = Array.isArray(btc?.rows) ? btc.rows : undefined
      return rows === undefined ? undefined : { rows: rows as never }
    },
    openInterest: async () => {
      const result = recordOf(await funding?.queryOpenInterestHistory?.({ asOf, window: '24h' }))
      if (result?.state !== 'available') return undefined
      const btc = Array.isArray(result.btc) ? result.btc : []
      const latest = recordOf(btc.at(-1))
      const change = recordOf(recordOf(result.change)?.btc)
      const change24hPct = numberAt(change, 'h24Pct')
      const observedAt = stringAt(latest, 'observedAt')
      return observedAt === undefined || change24hPct === undefined
        ? undefined
        : { change24hPct, observedAt }
    },
    funding: async () => {
      const result = recordOf(await funding?.queryFundingRateHistory?.({ asOf }))
      if (result?.state !== 'available') return undefined
      const btc = Array.isArray(result.btc) ? result.btc : []
      const latest = recordOf(btc.at(-1))
      const ratePercent = numberAt(latest, 'ratePercent')
      const observedAt = stringAt(latest, 'observedAt')
      return ratePercent === undefined || observedAt === undefined ? undefined : { ratePercent, observedAt }
    },
    price: () => readPriceLeg(asOf),
    sentiment: async () => {
      if (intelligence?.queryNewsSentiment === undefined) return { state: 'unavailable' as const }
      const view = await intelligence.queryNewsSentiment({
        asOf, window: '24h', scope: 'market', direction: 'all', limit: 100
      })
      return readSentimentLeg(view as never)
    }
  }
}

/** 从统一读口查一次背离（IPC / 其它能力读口共用）。 */
export function queryMarketDivergenceFromReadPorts(
  readPorts: CapabilityReadPortLookup,
  input: Readonly<{ asOf: string }>
): Promise<MarketDivergenceResult> {
  return queryMarketDivergenceAsync({
    asOf: input.asOf,
    read: divergenceLegReaderOf(readPorts, input.asOf)
  })
}
