import { cockpitPriceRuler, cockpitRiskReading } from '../../../../contracts/cockpitRisk'
import { footprintDensityPolicy } from '../../../../contracts/footprintDensity'
import type { LongShortRatioResult } from '../../../../contracts/longShortRatio'
import type { LiquidationMapReferenceResult } from '../../../../contracts/liquidationMapReference'
import type { DashboardFundingRateHistoryPoint } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'

/**
 * 卡面的**唯一派生层**（2026-12-08）：数据 → 原型的八个数字 + 四根针的角度 + 价位尺 + 三条线。
 *
 * 只算数、不拼句子（句子按文案键在组件里拼）；也不碰 DOM（写进 SVG 的事在 `cockpitCardApply`）。
 *
 * | 位置 | 数 | 来源 |
 * |---|---|---|
 * | 左表 | 持仓 24 小时变化 % | 7 日名义额序列：末点 vs 24 小时前（第 25 个点） |
 * | 左表副行 | 流入 / 爆仓 | **未接**（没有数据源，不编） |
 * | 中表 | 距下方带 −x% / 头顶墙 +y% | 清算地图 + `cockpitRiskReading`（唯一实现） |
 * | 右表 | 持仓名义额 | 同一份序列末点 |
 * | 右表副行 | 近 7 日区间 | 同一份序列最小/最大 |
 * | 资金费率 | 当期费率 % | 费率历史末点（真实百分比，正绿负红） |
 * | 多空比 | 三条 | 三条序列的同一个桶 |
 * | 价位尺 | 三面旗 | `cockpitPriceRuler`（带 / 现价 / 头顶墙） |
 */
export type CockpitCardAsset = 'btc' | 'eth'

export type CockpitCardView = Readonly<{
  asset: CockpitCardAsset
  obs: Readonly<{ asOf?: string; price?: number; change24hPct?: number }>
  left: Readonly<{ change24hPct?: number; angleDeg: number | null }>
  center: Readonly<{
    downPct?: number
    upPct?: number
    downAngle: number | null
    upAngle: number | null
    hasLiquidation: boolean
  }>
  right: Readonly<{ notionalUsd?: number; angleDeg: number | null; lowUsd?: number; highUsd?: number }>
  funding: Readonly<{ ratePercent8h: number | null }>
  ratios: Readonly<{
    topPositions: number | null
    topAccounts: number | null
    allAccounts: number | null
    series: Readonly<{
      topPositions: readonly number[]
      topAccounts: readonly number[]
      allAccounts: readonly number[]
      minimum: number
      maximum: number
    }> | null
  }>
  rail: Readonly<{
    minimum: number
    maximum: number
    step: number
    flags: readonly Readonly<{ key: 'band' | 'price' | 'overhead'; price: number }>[]
  }> | null
}>

export type CockpitCardInputs = Readonly<{
  asset: CockpitCardAsset
  notionalSeries?: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]
  fundingSeries?: readonly DashboardFundingRateHistoryPoint[]
  ratio?: Extract<LongShortRatioResult, { state: 'available' }>
  liquidation?: Extract<LiquidationMapReferenceResult, { state: 'available' }>
}>

/** 左/右小表 180° 面、中表 270° 弧：量程都写在这里一处。 */
export const cockpitCardPolicy = Object.freeze({
  /**
   * 左表：持仓 24 小时变化的量程 ±1%（180° 面 → 90°/1%）。
   * 这个数不是拍的：原型里 +0.45% 的针停在 40.50°，正是 0.45 × 90。
   */
  flowRangePct: 1,
  /** 中表：距离量程 ±2%（135°/2%，0 在正下方缺口）。 */
  riskRangePct: 2,
  /** 三条线取末 60 点：卡上只有 216×168，画满 168 点会糊成一条边。 */
  ratioPoints: 60,
  /** 「24 小时前」在 15 分钟序列里的位置：24 小时 = 96 格。 */
  barsPerDay: 96
})

export function cockpitCardView(inputs: CockpitCardInputs): CockpitCardView {
  const notional = (inputs.notionalSeries ?? []).filter((point) => Number.isFinite(point.notionalUsd) && point.notionalUsd > 0)
  const latest = notional.at(-1)
  const dayAgo = notional.at(-(cockpitCardPolicy.barsPerDay + 1))
  const change24hPct = latest !== undefined && dayAgo !== undefined && dayAgo.notionalUsd > 0
    ? ((latest.notionalUsd - dayAgo.notionalUsd) / dayAgo.notionalUsd) * 100
    : undefined

  const risk = inputs.liquidation === undefined ? undefined : cockpitRiskReading({
    asset: inputs.asset,
    markPrice: inputs.liquidation.lastPrice,
    levels: inputs.liquidation.levels,
    bandWidth: footprintDensityPolicy.bandWidth[inputs.asset]
  })
  const ruler = risk === undefined ? undefined : cockpitPriceRuler({
    price: risk.markPrice,
    ...(risk.nearBandHighPrice === undefined ? {} : { bandPrice: risk.nearBandHighPrice }),
    ...(risk.overheadPrice === undefined ? {} : { overheadPrice: risk.overheadPrice })
  })

  const levels = notional.map((point) => point.notionalUsd)
  const ratioLatest = (series: 'topPositions' | 'topAccounts' | 'allAccounts'): number | undefined =>
    inputs.ratio?.points[series].at(-1)?.ratio

  return Object.freeze({
    asset: inputs.asset,
    obs: Object.freeze({
      ...(inputs.liquidation === undefined ? {} : { asOf: inputs.liquidation.asOf, price: inputs.liquidation.lastPrice }),
      ...(change24hPct === undefined ? {} : { change24hPct })
    }),
    left: Object.freeze({
      ...(change24hPct === undefined ? {} : { change24hPct }),
      angleDeg: percentAngle(change24hPct, cockpitCardPolicy.flowRangePct)
    }),
    center: Object.freeze({
      ...(risk?.distancePct === undefined ? {} : { downPct: risk.distancePct }),
      ...(risk?.overheadPct === undefined ? {} : { upPct: risk.overheadPct }),
      downAngle: percentAngle(risk?.distancePct === undefined ? undefined : -Math.abs(risk.distancePct), cockpitCardPolicy.riskRangePct, 135),
      upAngle: percentAngle(risk?.overheadPct === undefined ? undefined : Math.abs(risk.overheadPct), cockpitCardPolicy.riskRangePct, 135),
      hasLiquidation: risk !== undefined
    }),
    right: Object.freeze({
      ...(latest === undefined ? {} : { notionalUsd: latest.notionalUsd }),
      angleDeg: levelAngle(latest?.notionalUsd, levels),
      ...(levels.length < 2 ? {} : { lowUsd: Math.min(...levels), highUsd: Math.max(...levels) })
    }),
    funding: Object.freeze({ ratePercent8h: inputs.fundingSeries?.at(-1)?.ratePercent ?? null }),
    ratios: Object.freeze({
      topPositions: ratioLatest('topPositions') ?? null,
      topAccounts: ratioLatest('topAccounts') ?? null,
      allAccounts: ratioLatest('allAccounts') ?? null,
      series: ratioSeriesOf(inputs.ratio)
    }),
    rail: ruler === undefined ? null : Object.freeze({
      minimum: ruler.minimum,
      maximum: ruler.maximum,
      step: ruler.step,
      flags: Object.freeze([
        ...(risk?.nearBandHighPrice === undefined ? [] : [{ key: 'band' as const, price: risk.nearBandHighPrice }]),
        { key: 'price' as const, price: risk?.markPrice ?? ruler.price },
        ...(risk?.overheadPrice === undefined ? [] : [{ key: 'overhead' as const, price: risk.overheadPrice }])
      ])
    })
  })
}

/** 百分比 → 角度：`±range` 映射到 `±sweep`（默认 90°，即 180° 面）。 */
export function percentAngle(percent: number | undefined, range: number, sweep = 90): number | null {
  if (percent === undefined || !Number.isFinite(percent) || !(range > 0)) return null
  return Math.max(-sweep, Math.min(sweep, (percent / range) * sweep))
}

/** 名义额在近 7 日区间里的位置 → 右表角度：最小 −90°、最大 +90°。 */
export function levelAngle(value: number | undefined, levels: readonly number[]): number | null {
  if (value === undefined || !Number.isFinite(value) || levels.length < 2) return null
  const low = Math.min(...levels)
  const high = Math.max(...levels)
  if (!(high > low)) return null
  return Math.max(-90, Math.min(90, ((value - low) / (high - low) * 2 - 1) * 90))
}

function ratioSeriesOf(ratio: CockpitCardInputs['ratio']): CockpitCardView['ratios']['series'] {
  if (ratio === undefined) return null
  const take = (series: 'topPositions' | 'topAccounts' | 'allAccounts'): readonly number[] =>
    ratio.points[series].slice(-cockpitCardPolicy.ratioPoints).map((point) => point.ratio)
  const topPositions = take('topPositions')
  const topAccounts = take('topAccounts')
  const allAccounts = take('allAccounts')
  if (topPositions.length < 2 || topAccounts.length < 2 || allAccounts.length < 2) return null
  const all = [...topPositions, ...topAccounts, ...allAccounts]
  return Object.freeze({
    topPositions, topAccounts, allAccounts,
    minimum: Math.min(...all), maximum: Math.max(...all)
  })
}
