import { describe, expect, it } from 'vitest'

import { FOOTPRINT_BOX_PADDING, footprintPlot, liquidationOverlayBands } from '@capabilities/derivatives/ui'

const box = { width: 900, height: 240, padding: FOOTPRINT_BOX_PADDING }

/** 真数据形状：价格档升序、金额是 base 币；最密的是 44,400–44,700。 */
const btc = {
  state: 'available' as const,
  asOf: '2026-12-07T08:00:00.000Z',
  windowMs: 7 * 24 * 3_600_000,
  barMs: 3_600_000,
  bars: 168,
  bands: {
    btc: [
      { lowPrice: 43_800, highPrice: 44_100, buyVolume: 900, sellVolume: 400 },
      { lowPrice: 44_100, highPrice: 44_400, buyVolume: 1_200, sellVolume: 500 },
      { lowPrice: 44_400, highPrice: 44_700, buyVolume: 90_000, sellVolume: 42_361 },
      { lowPrice: 44_700, highPrice: 45_000, buyVolume: 300, sellVolume: 200 }
    ],
    eth: []
  }
}

describe('足迹图的几何', () => {
  it('价格高的在上，行数等于档数', () => {
    const plot = footprintPlot(btc, 'btc', box)!
    expect(plot.bars).toHaveLength(4)
    // 第一行是最高价那档，最后一行是最低价那档。
    expect(plot.bars[0]!.highPrice).toBe(45_000)
    expect(plot.bars[3]!.lowPrice).toBe(43_800)
    // 行中心自上而下递增。
    expect(plot.bars[0]!.y).toBeLessThan(plot.bars[3]!.y)
  })

  it('最粗带按买卖合计定，落在真实最密的那一档（不是价格最高的那档）', () => {
    const plot = footprintPlot(btc, 'btc', box)!
    expect(plot.widest.lowPrice).toBe(44_400)
    expect(plot.widest.highPrice).toBe(44_700)
    expect(plot.widest.volume).toBe(132_361)
    // 横线就画在那一行上（按价格找那一根，别按下标猜：行序是价格降序）。
    const widestBar = plot.bars.find((bar) => bar.lowPrice === 44_400)!
    expect(plot.widest.y).toBeCloseTo(widestBar.y, 6)
  })

  it('买向右、卖向左，中轴共用', () => {
    const plot = footprintPlot(btc, 'btc', box)!
    const widest = plot.bars.find((bar) => bar.lowPrice === 44_400)!
    expect(widest.buyX).toBeGreaterThan(plot.axisX)
    expect(widest.sellX).toBeLessThan(plot.axisX)
    // 量越大的那边伸得越远。
    expect(widest.buyX - plot.axisX).toBeGreaterThan(widest.sellX === plot.axisX ? 0 : plot.axisX - widest.sellX)
  })

  it('右边距够放「最粗 …」整条标签：56 会把 41.9px 挤出视口（界面设计实测 93.86px）', () => {
    // 9px 等宽字体下 `最粗 44,400–44,700` 约 94px；标签从 plot 右缘 +4 起排，start 锚点。
    const labelWidth = 94
    expect(FOOTPRINT_BOX_PADDING.right).toBeGreaterThanOrEqual(labelWidth + 4)
    const plot = footprintPlot(btc, 'btc', box)!
    for (const bar of plot.bars) {
      expect(Math.max(bar.buyX, plot.axisX)).toBeLessThanOrEqual(box.width - box.padding.right)
    }
  })

  it('清算参考层：取最密两条价位带，重叠的并成一条', () => {
    const levels = [
      { price: 41_300, notionalUsd: 5.0e8 },
      { price: 43_000, notionalUsd: 1.0e8 },
      { price: 48_500, notionalUsd: 4.0e8 }
    ]
    // 档宽 300：41,300 与 41,450 相距不到一个档宽 → 并成一条，金额相加。
    const bands = liquidationOverlayBands([...levels, { price: 41_450, notionalUsd: 2.0e8 }], 300)
    expect(bands.map((band) => [band.lowPrice, band.highPrice])).toEqual([[41_150, 41_600], [48_350, 48_650]])
    expect(bands[0]!.notionalUsd).toBe(7.0e8)
    // 升序：价格低的在上面的比较里也在前面，画的时候一条一条对得上。
    expect(bands[0]!.lowPrice).toBeLessThan(bands[1]!.lowPrice)
  })

  it('打开清算层价格轴撑到能容下带，关掉恢复原样', () => {
    const plain = footprintPlot(btc, 'btc', box)!
    expect(plain.liquidationBands).toEqual([])
    const bands = liquidationOverlayBands([{ price: 41_300, notionalUsd: 5.0e8 }, { price: 48_500, notionalUsd: 4.0e8 }], 300)
    const overlaid = footprintPlot(btc, 'btc', box, bands)!
    expect(overlaid.liquidationBands).toHaveLength(2)
    // 带落在画布内，且足迹柱被压扁——这就是打开这一层的代价。
    for (const band of overlaid.liquidationBands) {
      expect(band.y).toBeGreaterThanOrEqual(box.padding.top - 1)
      expect(band.y + band.height).toBeLessThanOrEqual(box.height - box.padding.bottom + 1)
    }
    expect(overlaid.bars[0]!.rowHeight).toBeLessThan(plain.bars[0]!.rowHeight)
    // 关掉带就回到原几何：图不因为开过一次就变形。
    expect(footprintPlot(btc, 'btc', box)!.bars[0]!.rowHeight).toBe(plain.bars[0]!.rowHeight)
  })

  it('没有档位就没有图（返回 undefined，不画空框）', () => {
    expect(footprintPlot({ ...btc, bands: { btc: [], eth: [] } }, 'btc', box)).toBeUndefined()
  })

  /**
   * 清算带的聚簇（2026-12-07 真机：ETH 上出现 1,393–1,502 与 1,486–1,689 两条重叠带，
   * 且一条宽 203、占价格区间 40%）。四条数值断言钉住：宽度按资产、互不相交、一条也画、上限 3%。
   */
  const ethRange = { rangeLow: 1_240, rangeHigh: 1_740 }
  const ethLevels = [
    { price: 1_502, notionalUsd: 9.0e7 },
    { price: 1_486, notionalUsd: 8.0e7 },
    { price: 1_490, notionalUsd: 7.0e7 },
    { price: 1_689, notionalUsd: 6.0e7 },
    { price: 1_393, notionalUsd: 5.0e7 }
  ]

  it('ETH：每条带宽不超过 max(该资产档宽, 区间 3%)——200+ 宽那种被挡住', () => {
    // 区间的 3% 比 ETH 档宽（20）还窄，所以下限取档宽：一条正常带不会被误杀。
    const maximum = Math.max(20, (ethRange.rangeHigh - ethRange.rangeLow) * 0.03)
    const bands = liquidationOverlayBands(ethLevels, 20, { maximumBandWidth: maximum })
    expect(bands.length).toBeGreaterThan(0)
    for (const band of bands) expect(band.highPrice - band.lowPrice).toBeLessThanOrEqual(maximum + 1e-9)
    // 真机那次 203 宽的带：在这个上限下不可能再出现。
    const wide = liquidationOverlayBands(
      [{ price: 1_486, notionalUsd: 9.0e7 }, { price: 1_689, notionalUsd: 8.0e7 }], 20,
      { maximumBandWidth: (ethRange.rangeHigh - ethRange.rangeLow) * 0.03 }
    )
    expect(wide).toHaveLength(0)
  })

  it('任意两条带不重叠（下一条的下沿严格高于上一条的上沿）', () => {
    const bands = liquidationOverlayBands(ethLevels, 20, { maximumBandWidth: (ethRange.rangeHigh - ethRange.rangeLow) * 0.03 })
    for (let index = 1; index < bands.length; index += 1) {
      expect(bands[index]!.lowPrice).toBeGreaterThan(bands[index - 1]!.highPrice)
    }
  })

  it('只有一条独立簇时只画一条，不为了「两条」硬造', () => {
    // 五个价位全挤在 20 美元档宽内：这是同一簇，不是两簇。
    const clustered = [1_500, 1_503, 1_506, 1_509, 1_512].map((price) => ({ price, notionalUsd: 1.0e7 }))
    const bands = liquidationOverlayBands(clustered, 20, { maximumBandWidth: 200 })
    expect(bands).toHaveLength(1)
  })

  it('BTC：宽度仍按 300，两条带不重叠', () => {
    const bands = liquidationOverlayBands(
      [{ price: 41_300, notionalUsd: 5.0e8 }, { price: 48_500, notionalUsd: 4.0e8 }],
      300,
       { maximumBandWidth: (53_933 - 40_975) * 0.03 }
    )
    expect(bands).toHaveLength(2)
    expect(bands[0]!.highPrice - bands[0]!.lowPrice).toBeCloseTo(300, 6)
    expect(bands[1]!.lowPrice).toBeGreaterThan(bands[0]!.highPrice)
  })
})
