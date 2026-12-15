import { describe, expect, it } from 'vitest'

import { clusterLiquidationBands, cockpitPriceRuler, cockpitRiskReading, niceStep } from './cockpitRisk'

/**
 * 风险距离与底尺（2026-12-08）。这一条是三处的唯一来源，所以判据要具体到数：
 * 现价 90,146、下方带 82.8K–84.2K → 6.60%；头顶 91,200 是空头痛点 → 1.17%。
 *
 * 反向验证：把「近侧边」换成带的下沿、或把分母换成带价，这两个数就会变，用例必须红。
 */
// 下方连续五档（BTC 档宽 300）会连成一条 82,850–84,200 的带——这就是真机上那条 6.60% 的带。
const BTC_LEVELS = [
  { price: 83_000, notionalUsd: 8.0e8 },
  { price: 83_300, notionalUsd: 4.0e8 },
  { price: 83_600, notionalUsd: 3.0e8 },
  { price: 83_900, notionalUsd: 2.0e8 },
  { price: 84_050, notionalUsd: 1.0e8 },
  { price: 91_500, notionalUsd: 5.0e8 },
  { price: 70_000, notionalUsd: 9.0e8 }
]

describe('风险距离', () => {
  it('6.60%：现价减去下方带的上沿，除以现价', () => {
    const read = cockpitRiskReading({
      asset: 'btc', markPrice: 90_146, levels: BTC_LEVELS, maxShortPrice: 91_200
    })
    expect(read?.distancePct).toBeCloseTo(6.6, 1)
    expect(read?.nearBandHighPrice).toBeCloseTo(84_200, 0)
    expect(read?.nearBandLowPrice).toBeCloseTo(82_850, 0)
    // 头顶那道墙优先取空头痛点，而不是上方带。
    expect(read?.overheadPrice).toBe(91_200)
    expect(read?.overheadPct).toBeCloseTo(1.17, 1)
  })

  /**
   * 真机 2026-12-09：库里 183 档、相邻档距 ~58，`bandWidth` 300 让它们从最低价一路并成一条巨带，
   * 现价正落在这条带里 → 下方与上方都没有带 → 中表写「未接」。一条带必须有宽度上限。
   */
  it('密档地图不许并成一条巨带：现价上下都要有带，距离能算出来', () => {
    const dense = Array.from({ length: 183 }, (_, index) => ({
      price: 41_454 + index * 58,
      notionalUsd: 1e6 * (1 + (index % 7))
    }))
    const read = cockpitRiskReading({ asset: 'btc', markPrice: 47_480, levels: dense })
    expect(read?.distancePct, '密档时下方最近一条带不见了').toBeDefined()
    expect(read?.nearBandHighPrice).toBeLessThan(47_480)
    expect(read?.nearBandLowPrice).toBeDefined()
    // 一条带最多 5 档宽（5 × 300），绝不吞掉整段 41,454–52,029。
    expect((read!.nearBandHighPrice! - read!.nearBandLowPrice!)).toBeLessThanOrEqual(1_500 + 1e-6)
    expect(read?.overheadPrice).toBeGreaterThan(47_480)
  })

  it('没有下方带：距离为 undefined，不写 0（0 会被读成贴着清算带）', () => {
    const read = cockpitRiskReading({ asset: 'btc', markPrice: 10_000, levels: BTC_LEVELS })
    expect(read).toBeDefined()
    expect(read?.distancePct).toBeUndefined()
  })

  it('没有现价：整段 undefined（读不到，不是没有）', () => {
    expect(cockpitRiskReading({ asset: 'btc', markPrice: undefined, levels: BTC_LEVELS })).toBeUndefined()
    expect(cockpitRiskReading({ asset: 'btc', markPrice: 0, levels: BTC_LEVELS })).toBeUndefined()
  })

  it('带按档宽并：BTC 300 一档，相邻档并成一条', () => {
    const bands = clusterLiquidationBands([{ price: 83_000, notionalUsd: 1 }, { price: 83_200, notionalUsd: 2 }], 300)
    expect(bands).toHaveLength(1)
    expect(bands[0]?.notionalUsd).toBe(3)
    expect(bands[0]?.lowPrice).toBeCloseTo(82_850, 0)
    expect(bands[0]?.highPrice).toBeCloseTo(83_350, 0)
  })
})

describe('底尺', () => {
  it('三面旗都落在轴内，轴向外取整到 4–8 格', () => {
    const ruler = cockpitPriceRuler({ price: 90_146, bandPrice: 84_200, overheadPrice: 91_200 })
    expect(ruler).toBeDefined()
    if (ruler === undefined) return
    expect(ruler.price).toBe(90_146)
    expect(ruler.bandPrice).toBe(84_200)
    expect(ruler.overheadPrice).toBe(91_200)
    expect(ruler.minimum).toBeLessThan(ruler.bandPrice!)
    expect(ruler.maximum).toBeGreaterThan(ruler.overheadPrice!)
    const ticks = (ruler.maximum - ruler.minimum) / ruler.step
    expect(ticks).toBeGreaterThanOrEqual(4)
    expect(ticks).toBeLessThanOrEqual(9)
  })

  it('步长取 1/2/5 × 10^k', () => {
    expect(niceStep(1_000)).toBe(200)
    expect(niceStep(7_280)).toBe(2_000)
    expect(niceStep(500)).toBe(100)
    expect(niceStep(0)).toBe(1)
  })
})
