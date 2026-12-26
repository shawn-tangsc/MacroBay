import { describe, expect, it } from 'vitest'

import { buildFrozenChartSeries } from './dailyStrategyChartSeries'

const AS_OF = '2026-12-26T00:00:00.000Z'

function lookupOf(ports: Record<string, unknown>) {
  return { get: <T = unknown>(capabilityId: string): T | undefined => ports[capabilityId] as T | undefined }
}

describe('酉鸡冻结图表序列：纳指价格级读口与真实粒度', () => {
  it('ndx-7d 读口缺失 → not-wired；读口返回 index-level-series-unavailable → 原样标缺、不画线', async () => {
    const noReader = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [], readPorts: lookupOf({ 'market-watch': {} })
    })
    expect(noReader.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({ state: 'missing', reasonCode: 'not-wired', points: [] })

    const failed = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readIndexPriceSeries: () => ({ ok: false, instrument: 'index', range: '7d', asOf: AS_OF, reason: 'index-level-series-unavailable' })
        }
      })
    })
    expect(failed.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({
      state: 'missing', reasonCode: 'index-level-series-unavailable', points: []
    })
  })

  it('ndx-7d 成功：收盘价映射成 value，带 sourceId、proxy 标志与 1h 粒度', async () => {
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readIndexPriceSeries: () => ({
            ok: true, instrument: 'index', indexSource: 'real', proxy: false, symbol: 'USTEC',
            sourceId: 'realmarketapi-market', range: '7d', asOf: AS_OF,
            points: [{ at: '2026-12-25T23:00:00.000Z', close: 21500.5 }, { at: '2026-12-26T00:00:00.000Z', close: 21560.2 }]
          })
        }
      })
    })
    expect(block.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({
      state: 'available', sourceId: 'realmarketapi-market', resolution: '1h', flags: { proxy: false }
    })
    expect(block.series.find((entry) => entry.key === 'ndx-7d')?.points).toEqual([
      { at: '2026-12-25T23:00:00.000Z', value: 21500.5 },
      { at: '2026-12-26T00:00:00.000Z', value: 21560.2 }
    ])
  })

  it('黄金 15m 原始点、DXY 5m 原始点按真实粒度标，不统一写成 1d', async () => {
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readMacroMarketSeries: () => ({
            ok: true, seriesId: 'xau-usd', synthetic: false,
            points: [
              { at: '2026-12-25T23:30:00.000Z', value: 2650 },
              { at: '2026-12-25T23:45:00.000Z', value: 2651 },
              { at: '2026-12-26T00:00:00.000Z', value: 2652 }
            ]
          })
        },
        'event-trade': {
          queryDxyHistory: () => ({
            state: 'available', seriesId: 'dxy-synthetic', synthetic: true, to: AS_OF,
            points: [
              { at: '2026-12-25T23:50:00.000Z', value: 100.1 },
              { at: '2026-12-25T23:55:00.000Z', value: 100.2 },
              { at: '2026-12-26T00:00:00.000Z', value: 100.3 }
            ]
          })
        }
      })
    })
    expect(block.series.find((entry) => entry.key === 'gold-7d')).toMatchObject({ state: 'available', resolution: '15m' })
    expect(block.series.find((entry) => entry.key === 'dxy-7d')).toMatchObject({
      state: 'available', resolution: '5m', flags: { synthetic: true }
    })
  })
})
