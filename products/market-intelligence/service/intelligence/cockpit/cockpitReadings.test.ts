import { describe, expect, it } from 'vitest'

import {
  parseBasis, parseCvd, parseFundingArbitrage, parseLiquidationBuckets, parseLiquidationOrders,
  parseMaxPain, parseNetPositionV2, parseTakerVolume, parseWhalePositions
} from './cockpitReadings'

/**
 * 九条读数的解析（2026-12-08）。夹具全部是**真实响应的形状**，不是按文档编的：
 * - 净头寸 v2 是数组 `[秒, 净多, 净空]`；
 * - cvd 的 `time` 是**秒**，爆仓/K 线是**毫秒**；
 * - 爆仓额的美元额是**字符串**；
 * - 爆仓单 `side` 是数字 1/2（实测），`volUsd` 是美元；
 * - max-pain 一档一行，取金额最大那档；
 * - 鲸鱼 `size` 负数是空头，含开仓价与杠杆；
 * - arbitrage 的 `fundingRate` 是小数，契约里转成百分数。
 *
 * 每条都留一条「坏形状 → unavailable」的反向断言。
 */
describe('驾驶舱读数解析', () => {
  it('净头寸 v2：秒时间戳数组 → 毫秒桶 + 多空拆分', () => {
    const read = parseNetPositionV2({ code: 200, data: [[1796680800, -156.211, 205.9635]] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toEqual({ bucketMs: 1796680800000, netLongBase: -156.211, netShortBase: 205.9635 })
    expect(parseNetPositionV2({ data: [{ nope: 1 }] })).toEqual({ state: 'unavailable' })
    expect(parseNetPositionV2({ data: [] })).toEqual({ state: 'empty' })
  })

  it('CVD：秒时间戳、base 币三列', () => {
    const read = parseCvd({ code: 200, data: [{ time: 1796680800, taker_buy_vol: 3639.222, taker_sell_vol: 2914.873, cum_vol_delta: 724.349 }] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ bucketMs: 1796680800000, takerBuyBase: 3639.222, cumulativeDeltaBase: 724.349 })
    expect(parseCvd({ data: [{ time: 1 }] })).toEqual({ state: 'unavailable' })
  })

  it('主动买卖：**单位是美元**（实测键名带 _usd），v2 与聚合两种键都认', () => {
    // 真机响应：{"time":1794884400,"taker_buy_volume_usd":"281132360.04","taker_sell_volume_usd":"210146524.42"}
    const real = parseTakerVolume({ data: [{ time: 1794884400, taker_buy_volume_usd: '281132360.0445', taker_sell_volume_usd: '210146524.4233' }] })
    expect(real.state).toBe('available')
    if (real.state === 'available') expect(real.value[0]).toMatchObject({ buyUsd: 281132360.0445, sellUsd: 210146524.4233 })
    const single = parseTakerVolume({ data: [{ time: 1796680800, buy_vol: 100, sell_vol: 80 }] })
    expect(single.state).toBe('available')
    const aggregated = parseTakerVolume({ data: [{ time: 1796680800, aggregated_buy_volume: 5, aggregated_sell_volume: 4 }] })
    expect(aggregated.state).toBe('available')
    expect(parseTakerVolume({ data: [{ time: 1796680800, buy_vol: 'x' }] })).toEqual({ state: 'unavailable' })
  })

  it('基差：毫秒 timestamp、basis 是报价币差额', () => {
    const read = parseBasis([{ indexPrice: '47325.19', basisRate: '-0.0006', futuresPrice: '47297.20', basis: '-27.995', timestamp: 1796666400000 }])
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ bucketMs: 1796666400000, basisQuote: -27.995, basisRate: -0.0006 })
    expect(parseBasis([{ basis: '1' }])).toEqual({ state: 'unavailable' })
  })

  it('爆仓额：毫秒时间、美元额是字符串', () => {
    const read = parseLiquidationBuckets({ data: [{ time: 1796680800000, long_liquidation_usd: '367709.14', short_liquidation_usd: '1397938.19' }] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ bucketMs: 1796680800000, longUsd: 367709.14, shortUsd: 1397938.19 })
    expect(parseLiquidationBuckets({ data: [{ time: 1796680800000 }] })).toEqual({ state: 'unavailable' })
  })

  it('爆仓单：side 数字 1/2，按金额降序（第一行就是最大单笔）', () => {
    const read = parseLiquidationOrders({ data: [
      { cexname: 'Binance', price: 47000, qty: 1, volUsd: 200000, side: 1, createTime: 1796653939000 },
      { cexname: 'Binance', price: 47100, qty: 2, volUsd: 300000, side: 2, createTime: 1796654000000 }
    ] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ volUsd: 300000, side: 'short' })
    expect(read.value[1]).toMatchObject({ side: 'long' })
    expect(parseLiquidationOrders({ data: [{ cexname: 'Binance', price: 1, qty: 1, volUsd: 1, side: 9, createTime: 1 }] }))
      .toEqual({ state: 'unavailable' })
  })

  it('最大痛点：一档一行，取多空合计金额最大那档', () => {
    const read = parseMaxPain({ data: [
      { symbol: 'BTC', price: 47000, longRisk: 0.9, shortRisk: 0.9, maxLongLiquidationLevel: 100, maxLongLiquidationPrice: 48000, maxShortLiquidationLevel: 100, maxShortLiquidationPrice: 46000 },
      { symbol: 'BTC', price: 47881, longRisk: 0.97, shortRisk: 0.97, maxLongLiquidationLevel: 41665420, maxLongLiquidationPrice: 49008.74, maxShortLiquidationLevel: 41879175, maxShortLiquidationPrice: 46676.48 }
    ] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value.maxLongPrice).toBe(49008.74)
    expect(read.value.maxShortPrice).toBe(46676.48)
    expect(parseMaxPain({ data: [{ symbol: 'BTC' }] })).toEqual({ state: 'unavailable' })
  })

  it('鲸鱼持仓：size 负即空头，保留开仓价与杠杆', () => {
    const read = parseWhalePositions({ data: [
      { coin: 'BTC', entryPrice: 47328.2, leverage: 13, liquidationPrice: 57291.97, margin: 6896632.6, positionUsd: 89656224.0, size: -1891.48, userId: '0x3ff5' },
      { coin: 'ETH', entryPrice: 1453.38, leverage: 8, liquidationPrice: 1200.5, margin: 100.0, positionUsd: 50000, size: 30.1, userId: '0x212d' }
    ] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ direction: 'short', leverage: 13, entryPrice: 47328.2, sizeBase: 1891.48 })
    expect(read.value[1]).toMatchObject({ direction: 'long', coin: 'ETH' })
    expect(parseWhalePositions({ data: [{ coin: 'BTC', size: 1 }] })).toEqual({ state: 'unavailable' })
  })

  it('跨所费率：小数转百分数（契约里只有百分数一种写法）', () => {
    const read = parseFundingArbitrage({ data: [{ symbol: 'BTCUSDT', exchangeName: 'Binance', fundingRate: 0.0001, threeDayFundingRate: 0.0003 }] })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ fundingRatePct: 0.01, threeDayPct: 0.03 })
    expect(parseFundingArbitrage({ data: [{ symbol: 'BTCUSDT' }] })).toEqual({ state: 'unavailable' })
  })
})
