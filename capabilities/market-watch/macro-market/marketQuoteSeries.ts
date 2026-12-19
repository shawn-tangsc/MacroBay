/**
 * 行情半（quotes）的分钟级 bar 品种名：美元（合成/真实）、黄金、离岸人民币、稳定币溢价。
 *
 * 从原 `macroMarketSeries` 拆出：同一张存储表里还有宏观序列半（rates / daily / treasury 三族，
 * 留给 macro-research）；bar 一族才属于行情能力。
 *
 * 名字一律用**品种**，不用供应商：换源时不必改名，来源记在记录自己的 `sourceId` 上。
 */
export const macroMarketBarSeries = Object.freeze({
  dollarIndex: 'dxy-synthetic', gold: 'xau-usd', offshoreYuan: 'usd-cnh', stablecoinPeg: 'usdt-usd',
  /** The licensed ICE index, written to this same store by the RealMarketAPI collector. */
  dollarIndexReal: 'dxy-real'
} as const)

export const macroMarketBarSeriesIds: readonly string[] = Object.freeze(Object.values(macroMarketBarSeries))
