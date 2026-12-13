import { footprintDensityPolicy } from './footprintDensity'

/**
 * 「现价离清算带还有多远」的唯一实现（2026-12-08）。
 *
 * 三处只调这里：中央表指针、结论句、底尺的清算带旗子。分开算就会出现
 * 「针说 6.6%、句子说 6.4%」——同一条读数两句不同的话，读者只会信小的那个。
 *
 * **这与足迹图上那两条叠加带不是一回事**，别合并：
 * - 叠加带回答「哪两条带金额最大」，按金额排序，画在图上；
 * - 这里回答「离现价最近的那条带在哪」，按价格排序，出读数。
 * 两个问题、两种排序，硬合成一个函数就会让图上的带跟着现价跳。
 *
 * 带是**模型估算**（源见 `liquidationMapReferencePolicy`），不是交易所强平数据。
 */
export type CockpitLiquidationBand = Readonly<{ lowPrice: number; highPrice: number; notionalUsd: number }>

/**
 * 把散档并成带：相邻档的中心距不超过 `bandWidth` 就并，一条带一个区间。
 *
 * `maximumBandWidth` 是**一条带能有多宽**的上限：清算地图的档位很密（真实数据 183 档、相邻档距 ~58），
 * 只要 `bandWidth`（300）大于档距，整张图就会从最低价一路并成一条巨带，而现价正落在这条带里——
 * 于是「下方最近一条带」和「头顶那道墙」都不存在，中表只能写「未接」（2026-12-09 真机）。
 * 上限按价格跨度取（与足迹图叠加带同一条规则：一条带吞掉整个区间比少画一条糟得多）。
 */
export function clusterLiquidationBands(
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[],
  bandWidth: number,
  maximumBandWidth: number = Number.POSITIVE_INFINITY
): readonly CockpitLiquidationBand[] {
  if (!(bandWidth > 0) || levels.length === 0) return Object.freeze([])
  const usable = levels
    .filter((level) => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.notionalUsd))
    .sort((left, right) => left.price - right.price)
  const half = bandWidth / 2
  const bands: CockpitLiquidationBand[] = []
  for (const level of usable) {
    const lowPrice = level.price - half
    const highPrice = level.price + half
    const last = bands.at(-1)
    if (last !== undefined && lowPrice <= last.highPrice) {
      const mergedHigh = Math.max(last.highPrice, highPrice)
      // 并进这一条会让它宽过上限：另起一条，绝不吞掉整个区间。
      if (mergedHigh - last.lowPrice <= maximumBandWidth) {
        bands[bands.length - 1] = Object.freeze({
          lowPrice: last.lowPrice,
          highPrice: mergedHigh,
          notionalUsd: last.notionalUsd + level.notionalUsd
        })
        continue
      }
    }
    bands.push(Object.freeze({ lowPrice, highPrice, notionalUsd: level.notionalUsd }))
  }
  return Object.freeze(bands)
}

export type CockpitRiskReading = Readonly<{
  markPrice: number
  /** 现价下方最近那条带的上沿（近侧边）。没有下方带时为 undefined。 */
  nearBandLowPrice?: number
  nearBandHighPrice?: number
  /** 距下方带近侧边的百分比：`(现价 − 近侧边) / 现价 × 100`，恒为正。 */
  distancePct?: number
  /** 头顶第一道墙（空头最大痛点价；没取到就退回上方最近那条带的低沿）。 */
  overheadPrice?: number
  /** 到头顶那道墙的百分比：`(墙 − 现价) / 现价 × 100`，恒为正。 */
  overheadPct?: number
}>

export function cockpitRiskReading(input: Readonly<{
  asset: 'btc' | 'eth'
  markPrice: number | undefined
  levels?: readonly Readonly<{ price: number; notionalUsd: number }>[]
  /** 空头最大痛点价：头顶那道墙的首选。 */
  maxShortPrice?: number
  bandWidth?: number
}>): CockpitRiskReading | undefined {
  const markPrice = input.markPrice
  if (markPrice === undefined || !Number.isFinite(markPrice) || !(markPrice > 0)) return undefined
  const bandWidth = input.bandWidth ?? footprintDensityPolicy.bandWidth[input.asset]
  // 一条带最宽几档：真实清算地图档位很密（183 档、相邻档距 ~58），不设上限时整张图会并成
  // 一条从最低价到最高价的巨带，现价正好落在带里 → 「下方最近一条带」不存在 → 中表只能写「未接」。
  const bands = clusterLiquidationBands(input.levels ?? [], bandWidth, bandWidth * 5)

  const below = bands.filter((band) => band.highPrice <= markPrice).at(-1)
  const above = bands.find((band) => band.lowPrice >= markPrice)
  const overheadCandidate = input.maxShortPrice !== undefined && input.maxShortPrice > markPrice
    ? input.maxShortPrice
    : above?.lowPrice

  return Object.freeze({
    markPrice,
    ...(below === undefined ? {} : {
      nearBandLowPrice: below.lowPrice,
      nearBandHighPrice: below.highPrice,
      distancePct: ((markPrice - below.highPrice) / markPrice) * 100
    }),
    ...(overheadCandidate === undefined ? {} : {
      overheadPrice: overheadCandidate,
      overheadPct: ((overheadCandidate - markPrice) / markPrice) * 100
    })
  })
}

export type CockpitPriceRuler = Readonly<{
  minimum: number
  maximum: number
  step: number
  /** 三个旗位：清算带近侧边、现价、头顶那道墙（缺哪个就不给哪个）。 */
  bandPrice?: number
  /** 现价旗：行情快照没读到时可以不给（2026-12-12：没现价时整条尺不该消失）。 */
  price?: number
  overheadPrice?: number
}>

/** 现价上下各留 2% 的空白，再向外取整到「好看」的步长——轴不能贴着旗子，也不能每来一条带就伸缩。 */
export function cockpitPriceRuler(input: Readonly<{
  price?: number
  bandPrice?: number
  overheadPrice?: number
}>): CockpitPriceRuler | undefined {
  const candidates = [input.price, input.bandPrice, input.overheadPrice]
    .filter((value): value is number => value !== undefined && Number.isFinite(value) && value > 0)
  // 一面旗都没有就整条尺不画；只有清算两面旗时照画（现价那面旗缺席而已，
  // 用户 2026-12-12：行情没到时整条尺消失，读者以为卡坏了）。
  /*
   * 量程按**内容**算（用户 2026-12-09：三面旗只占 230 点，却被写进 2,500 点的尺子里挤成一团）。
   * 取「三面旗 + 现价」的最小/最大值，上下各加内容跨度的 10%。
   */
  const rawLow = Math.min(...candidates)
  const rawHigh = Math.max(...candidates)
  const span = rawHigh - rawLow > 0 ? rawHigh - rawLow : (input.price ?? rawHigh) * 0.002
  const low = rawLow - span * 0.1
  const high = rawHigh + span * 0.1
  if (!(high > low)) return undefined
  const step = niceStep(high - low)
  return Object.freeze({
    minimum: Math.max(0, Math.floor(low / step) * step),
    maximum: Math.ceil(high / step) * step,
    step,
    price: input.price,
    ...(input.bandPrice === undefined ? {} : { bandPrice: input.bandPrice }),
    ...(input.overheadPrice === undefined ? {} : { overheadPrice: input.overheadPrice })
  })
}

/**
 * 「好看」的步长：1 / 2 / 5 × 10^k，让整条轴落在 4–8 格。
 * 写死在表里而不是一路取整，是为了 BTC（82,000–94,000，每格 2,000）与 ETH
 * （1,200–1,700，每格 100）都得到同样可读的格数。
 */
export function niceStep(span: number): number {
  if (!Number.isFinite(span) || !(span > 0)) return 1
  const rough = span / 6
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  for (const factor of [1, 2, 5, 10] as const) {
    if (rough <= factor * magnitude) return factor * magnitude
  }
  return 10 * magnitude
}
