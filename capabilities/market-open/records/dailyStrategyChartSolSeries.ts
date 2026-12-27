/**
 * 行情带 SOL 的冻结序列（酉鸡 2026-12-27）：与 BTC/ETH 同一币安现货读口（SOLUSDT），只进图表块供
 * 行情带展示，不进判断输入 instruments。缺读口、读不到、无点都显式 missing + reason，不补点。
 */
import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'
import type { ChartSeriesBlock } from '../contracts/verdictRecord'
import type { AnyRecord, PriceSeriesReadingLike } from './dailyStrategyChartTypes'

type SeriesEntry = ChartSeriesBlock['series'][number]

const SOL_SPOT_BASIS: CryptoSpotPriceBasis = Object.freeze({
  market: 'crypto-spot', instrument: 'sol', sourceId: 'binance-spot-market',
  venue: 'binance-spot', symbol: 'SOLUSDT', quoteCurrency: 'USDT'
})

export async function solChartSeriesOf(input: Readonly<{
  asOf: string
  readPriceSeries: ((request: AnyRecord) => Promise<PriceSeriesReadingLike>) | undefined
}>): Promise<SeriesEntry> {
  if (input.readPriceSeries === undefined) {
    return { key: 'sol-24h', owner: 'market-watch', state: 'missing', reasonCode: 'not-wired', points: [] }
  }
  try {
    const reading = await input.readPriceSeries({
      instrument: 'sol', range: '24h', asOf: input.asOf, priceBasis: SOL_SPOT_BASIS
    })
    if (reading.ok && Array.isArray(reading.points) && reading.points.length > 0) {
      return {
        key: 'sol-24h',
        owner: 'market-watch',
        state: 'available',
        points: reading.points.map((point) => ({ at: point.at, value: point.close })),
        sourceId: reading.priceBasis?.sourceId ?? 'binance-spot-market',
        priceBasis: { sourceId: 'binance-spot-market', symbol: 'SOLUSDT', kind: 'spot' },
        observedAt: input.asOf,
        resolution: '5m'
      }
    }
    return {
      key: 'sol-24h', owner: 'market-watch', state: 'missing',
      reasonCode: reading.reason ?? 'series-empty', points: []
    }
  } catch {
    return { key: 'sol-24h', owner: 'market-watch', state: 'missing', reasonCode: 'reader-threw', points: [] }
  }
}
