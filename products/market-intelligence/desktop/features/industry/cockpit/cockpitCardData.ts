import { cockpitPriceRuler, cockpitRiskReading } from '../../../../contracts/cockpitRisk'
import { footprintDensityPolicy } from '../../../../contracts/footprintDensity'
import type { LongShortRatioResult } from '../../../../contracts/longShortRatio'
import type { LiquidationMapReferenceResult } from '../../../../contracts/liquidationMapReference'
import type { DashboardFundingRateHistoryPoint, DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'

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

/**
 * 从宿主那四份状态里取出卡面要的输入（2026-12-09）。
 *
 * 卡面与抽屉**读同一份 view**：两边都从这里取输入、再交给 `cockpitCardView` 算一次。
 * 抽屉里另写一段「取哪条序列、什么才算 available」的判据，就会在两处各算一套读数。
 */
export function cockpitCardInputs(from: Readonly<{
  asset: CockpitCardAsset
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  ratio?: Readonly<{ state: Readonly<{ state: string }> & Partial<Readonly<{ result: Extract<LongShortRatioResult, { state: 'available' }> }>> }>
  liquidation?: Readonly<{ state: Readonly<{ state: string }> & Partial<Readonly<{ result: Extract<LiquidationMapReferenceResult, { state: 'available' }> }>> }>
}>): CockpitCardInputs {
  const { asset } = from
  const positioningSeries = from.positioning?.state === 'available'
    ? (asset === 'eth' ? from.positioning.eth : from.positioning.btc)
    : undefined
  const fundingSeries = from.funding?.state === 'available' || from.funding?.state === 'partial'
    ? (asset === 'eth' ? from.funding.eth : from.funding.btc)
    : undefined
  const ratio = from.ratio?.state.state === 'available' ? from.ratio.state.result : undefined
  const liquidation = from.liquidation?.state.state === 'available' ? from.liquidation.state.result : undefined
  return {
    asset,
    ...(positioningSeries === undefined ? {} : { notionalSeries: positioningSeries }),
    ...(fundingSeries === undefined ? {} : { fundingSeries }),
    ...(ratio === undefined ? {} : { ratio }),
    ...(liquidation === undefined ? {} : { liquidation })
  }
}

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

/**
 * view → 渲染描述（2026-12-08 第二笔）：卡面从「定稿冻结值」换成**实时值**。
 *
 * 只做映射，不做判定：哪一段能读、哪一段读不到，由 `cockpitCardView` 决定；
 * 读不到的段这里一律映射成 `text.notConnected` 与 `angle: null`（指针隐藏），**不沿用旧数、不写 0**。
 */
export function cockpitRenderFromView(
  view: CockpitCardView,
  text: Readonly<{ notConnected: string; range7d: string; flowSubNotConnected: string }>
    & Partial<import('./cockpitText').CockpitCardText>,
  formatTime?: (instant: string, precision?: 'minute' | 'second') => string
): import('./cockpitCardApply').CockpitCardRender {
  const obsParts: string[] = []
  if (view.obs.asOf !== undefined && formatTime !== undefined) obsParts.push(`OBS ${formatTime(view.obs.asOf, 'minute')}`)
  if (view.obs.price !== undefined) obsParts.push(Math.round(view.obs.price).toLocaleString('en-US'))
  if (view.obs.change24hPct !== undefined) {
    obsParts.push(`24h ${view.obs.change24hPct < 0 ? '−' : '+'}${Math.abs(view.obs.change24hPct).toFixed(1)}%`)
  }
  const funding = view.funding.ratePercent8h
  const notConnected = text.notConnected
  return {
    // 标签**必须来自文案表**：这里曾写成空串，写值那一步照写，把美术层自带的定稿文字擦成了空白
    // （2026-12-08 真机第三次「文字全丢」）。缺键就不传，交给美术层自己的默认值。
    labels: {
      ...(text.title === undefined ? {} : { title: text.title }),
      ...(text.dialFlow === undefined ? {} : { flow: text.dialFlow }),
      ...(text.dialRisk === undefined ? {} : { risk: text.dialRisk }),
      ...(text.dialRemaining === undefined ? {} : { remaining: text.dialRemaining }),
      ...(text.funding === undefined ? {} : { funding: text.funding }),
      ...(text.ratios === undefined ? {} : { ratios: text.ratios }),
      ...(text.ratioTopAccounts === undefined ? {} : { legendTopAccounts: text.ratioTopAccounts }),
      ...(text.ratioAllAccounts === undefined ? {} : { legendAllAccounts: text.ratioAllAccounts }),
      ...(text.ratioTopPositions === undefined ? {} : { legendTopPositions: text.ratioTopPositions })
    } as never,
    obs: obsParts.length === 0 ? notConnected : obsParts.join(' · '),
    fund: funding === null ? notConnected : `${funding < 0 ? '−' : '+'}${Math.abs(funding).toFixed(4)}%`,
    fundNegative: funding !== null && funding < 0,
    lv1: view.left.change24hPct === undefined ? notConnected : `${view.left.change24hPct < 0 ? '−' : '+'}${Math.abs(view.left.change24hPct).toFixed(2)}%`,
    lv2: view.left.change24hPct === undefined ? notConnected : text.flowSubNotConnected,
    rv1: view.right.notionalUsd === undefined ? notConnected
      : view.right.notionalUsd >= 1e9 ? `$${(view.right.notionalUsd / 1e9).toFixed(2)}B` : `$${Math.round(view.right.notionalUsd).toLocaleString('en-US')}`,
    rv2: view.right.lowUsd === undefined || view.right.highUsd === undefined
      ? notConnected
      : text.range7d.replace('{range}', `${(view.right.lowUsd / 1e9).toFixed(2)}–${(view.right.highUsd / 1e9).toFixed(2)}`),
    mv1: view.center.downPct === undefined ? notConnected : `−${Math.abs(view.center.downPct).toFixed(2)}%`,
    mv2: view.center.upPct === undefined ? notConnected : `+${Math.abs(view.center.upPct).toFixed(2)}%`,
    hasLiquidation: view.center.hasLiquidation,
    leftAngle: view.left.angleDeg,
    rightAngle: view.right.angleDeg,
    downAngle: view.center.downAngle,
    upAngle: view.center.upAngle,
    ratios: {
      topAccounts: view.ratios.topAccounts === null ? notConnected : view.ratios.topAccounts.toFixed(2),
      allAccounts: view.ratios.allAccounts === null ? notConnected : view.ratios.allAccounts.toFixed(2),
      topPositions: view.ratios.topPositions === null ? notConnected : view.ratios.topPositions.toFixed(2)
    },
    // 图的坐标口径沿用定稿（固定 v0/v1 与网格），只换三条线的数据点。
    series: view.ratios.series === null ? null : {
      topPositions: view.ratios.series.topPositions,
      topAccounts: view.ratios.series.topAccounts,
      allAccounts: view.ratios.series.allAccounts,
      v0: 1, v1: 5.6, grid: [2, 3, 4, 5]
    },
    rail: view.rail === null ? null : {
      minimum: view.rail.minimum, maximum: view.rail.maximum,
      tickFrom: Math.ceil(view.rail.minimum / view.rail.step) * view.rail.step, tickTo: view.rail.maximum,
      step: view.rail.step, flags: view.rail.flags
    }
  }
}
