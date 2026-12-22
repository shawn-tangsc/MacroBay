import { describe, expect, it } from 'vitest'

import { parseLiquidationMapReference, readLiquidationLevels } from './liquidationMapParsing'

/**
 * 夹具照 2026-12-07 的真实响应裁剪：三项（Binance/OKX/Bybit），每项
 * `instrument.CexName` + `liqMap_Lv2{ "<price>": [[price, notionalUsd, null, null]] }`。
 */
const level = (price: number, notionalUsd: number) => [[price, notionalUsd, null, null] as const]
const asOf = '2026-12-07T05:00:00.000Z'

function payload(overrides: Record<string, unknown> = {}) {
  return {
    code: 200,
    msg: 'success',
    data: {
      lastPrice: 47_767,
      rangeHigh: 53_012,
      rangeLow: 40_705,
      data: [
        { instrument: { symbol: 'BTC', createTime: 1, instrumentId: 1, CexName: 'Binance' },
          liqMap_Lv2: { '45479': level(45_479, 23_745_794.9), '44301': level(44_301, 10_512_500.01) } },
        { instrument: { symbol: 'BTC', createTime: 1, instrumentId: 2, CexName: 'OKX' },
          liqMap_Lv2: { '45479': level(45_479, 1) } },
        { instrument: { symbol: 'BTC', createTime: 1, instrumentId: 3, CexName: 'Bybit' },
          liqMap_Lv2: { '45479': level(45_479, 2) } }
      ],
      ...overrides
    }
  }
}

describe('清算地图参考层解析', () => {
  it('只取 Binance 那一项，不把多所合并值算两遍', () => {
    const result = parseLiquidationMapReference({ payload: payload(), asset: 'btc', asOf })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.levels.map(entry => entry.price)).toEqual([44_301, 45_479])
    // Binance 的 23,745,794.9 原样进来；不是三家相加。
    expect(result.levels[1]!.notionalUsd).toBe(23_745_794.9)
    // 现价与区间用源给的，不自己另取一条。
    expect(result.lastPrice).toBe(47_767)
    expect(result.rangeLow).toBe(40_705)
  })

  it('金额单位与「估算」标记一起带给界面', () => {
    const result = parseLiquidationMapReference({ payload: payload(), asset: 'btc', asOf })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.notionalUnit).toBe('usd')
    expect(result.estimated).toBe(true)
  })

  it('挑不到 Binance 就判读不到，不退回「随便取一项」', () => {
    const onlyOkx = payload({ data: [
      { instrument: { symbol: 'BTC', CexName: 'OKX' }, liqMap_Lv2: { '45479': level(45_479, 1) } }
    ] })
    expect(parseLiquidationMapReference({ payload: onlyOkx, asset: 'btc', asOf }).state).toBe('unavailable')
  })

  it('金额为 0 的档位不造带；尾部的 null 位置不算数', () => {
    const levels = readLiquidationLevels({ '45000': level(45_000, 0), '46000': level(46_000, 5) })!
    expect(levels).toEqual([{ price: 46_000, notionalUsd: 5 }])
  })

  it('坏形状一律读不到：缺现价、档位非数字、条目不是数组', () => {
    expect(parseLiquidationMapReference({ payload: payload({ lastPrice: 'x' }), asset: 'btc', asOf }).state).toBe('unavailable')
    expect(parseLiquidationMapReference({ payload: { code: 200, data: {} }, asset: 'btc', asOf }).state).toBe('unavailable')
    expect(readLiquidationLevels({ '45000': [[45_000, 'x']] })).toBeUndefined()
    expect(readLiquidationLevels({ '45000': 'x' })).toBeUndefined()
  })

  it('一个档位都没有是 empty（确实没有估算），不是读不到', () => {
    const nothing = payload({ data: [
      { instrument: { symbol: 'BTC', CexName: 'Binance' }, liqMap_Lv2: {} }
    ] })
    expect(parseLiquidationMapReference({ payload: nothing, asset: 'btc', asOf }).state).toBe('empty')
  })
})
