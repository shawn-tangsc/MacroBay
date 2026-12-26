import type { FootprintAsset } from '../../../contracts/footprintDensity'
import type { OpenInterestWindow } from '../../../contracts/openInterestHistory'
import type { DashboardFundingRateHistoryState, DashboardFundingRateHistoryPoint } from '../../../model/dashboardFundingRateHistoryModel'
import type { DashboardPositioningPoint, DashboardPositioningViewState } from '../../../model/dashboardOpenInterestModel'
import { formatDashboardNotional } from '../../../model/dashboardOpenInterestModel'
import { usd } from '../cockpitExtrasFormat'
import { percentFixedFive } from '../../shared/percentDigits'

/**
 * 戌狗详情页的纯模型：区块表、两档画布、数值格式化与读数投影。
 *
 * 设计稿的 trace.js 描点、写死数字、时间段一律不进这里；本文件只认真实读口给出的形状。
 */
export const DOG_DETAIL_SECTION_IDS = ['duty', 'orders', 'whales', 'footprint', 'series', 'map', 'heatmap', 'bars', 'ratios'] as const
export type DogDetailSectionId = (typeof DOG_DETAIL_SECTION_IDS)[number]
/** 顶栏「N 段」= 内容自己的区块表长度（左 4 + 右 5），不写死。 */
export const DOG_DETAIL_SECTION_COUNT = DOG_DETAIL_SECTION_IDS.length

export type DogDetailAsset = FootprintAsset
export type DogDetailWindow = OpenInterestWindow

export type DogDetailFit = Readonly<{
  landscape: boolean
  scale: number
  /** 虚拟画布宽/高（1080×1895 或 1728(起)×1080）。 */
  dw: number
  dh: number
  /** 虚拟画布在容器里的偏移（居中留边）。 */
  left: number
  top: number
}>

/**
 * 设计稿 fitStage 的等比公式，按**内容容器**尺寸算（不读 window）：
 * - 横屏：`容器宽/容器高 ≥ 1.25` 且 `容器宽 ≥ 1100`；先 `s=高/1080`，宽度不够 1728 就改按宽缩，
 *   否则虚拟宽按窗口拉开；
 * - 竖版：`s = min(宽/1080, 高/1895)`。
 */
export function dogDetailFit(containerWidth: number, containerHeight: number): DogDetailFit {
  const width = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 1080
  const height = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : 1895
  const landscape = width / height >= 1.25 && width >= 1100
  if (landscape) {
    let scale = height / 1080
    let dw: number
    if (width / scale < 1728) {
      scale = width / 1728
      dw = 1728
    } else {
      dw = width / scale
    }
    return { landscape: true, scale, dw, dh: 1080, left: 0, top: Math.max(0, (height - 1080 * scale) / 2) }
  }
  const scale = Math.min(width / 1080, height / 1895)
  return {
    landscape: false,
    scale,
    dw: 1080,
    dh: 1895,
    left: Math.max(0, (width - 1080 * scale) / 2),
    top: Math.max(0, (height - 1895 * scale) / 2)
  }
}

/** 带符号百分比（详情页）：固定 5 位小数；正数带 +、负数带 −，四舍五入成 0 时不带负号。 */
export function formatSignedPercent(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return ''
  const digits = percentFixedFive(value)
  if (digits === '0.00000') return '0.00000%'
  return `${value > 0 ? '+' : '−'}${digits}%`
}

/** 资金费率（详情页）：库里已是百分数；固定 5 位小数，四舍五入成 0 时不带负号（不乘 100）。 */
export function formatFundingRate(value: number | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined
  const digits = percentFixedFive(value)
  if (digits === '0.00000') return '0.00000%'
  return `${value > 0 ? '+' : '−'}${digits}%`
}

/** 价格：千分位、最多两位小数（设计稿列表里的 46,596.78 / 46,626.4）。 */
export function formatPrice(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** 金额：与清单/巨鲸/图例同一写法（K / M / B 一位小数）。 */
export function formatUsd(value: number): string {
  return usd(value)
}

export { formatDashboardNotional }

/** 当前资产在 positioning 里的序列；没有就 undefined（不拿另一个资产顶）。 */
export function positioningSeriesOf(
  positioning: DashboardPositioningViewState | undefined,
  asset: DogDetailAsset
): readonly DashboardPositioningPoint[] | undefined {
  if (positioning?.state !== 'available') return undefined
  return asset === 'eth' ? positioning.eth : positioning.btc
}

/** 当前资产的 24h/1h 变化（同一个 positioning 投影）。 */
export function positioningChangeOf(
  positioning: DashboardPositioningViewState | undefined,
  asset: DogDetailAsset
): Readonly<{ h1Pct?: number; h24Pct?: number }> | undefined {
  if (positioning?.state !== 'available') return undefined
  return asset === 'eth' ? positioning.changeEth : positioning.changeBtc
}

/** 资金费率序列（可能只有一支：partial 时缺的那支是 undefined）。 */
export function fundingSeriesOf(
  funding: DashboardFundingRateHistoryState | undefined,
  asset: DogDetailAsset
): readonly DashboardFundingRateHistoryPoint[] | undefined {
  if (funding?.state === 'available' || funding?.state === 'partial') return asset === 'eth' ? funding.eth : funding.btc
  return undefined
}

/** 近 24 小时 / 7 天：以序列末点为基准往前切，无齿不补点。 */
export function sliceFundingWindow(
  series: readonly DashboardFundingRateHistoryPoint[],
  window: DogDetailWindow
): readonly DashboardFundingRateHistoryPoint[] {
  const last = series.at(-1)
  if (last === undefined) return series
  const span = window === '24h' ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000
  const since = Date.parse(last.observedAt) - span
  return series.filter((point) => Date.parse(point.observedAt) >= since)
}

export function latestFundingOf(
  funding: DashboardFundingRateHistoryState | undefined,
  asset: DogDetailAsset
): DashboardFundingRateHistoryPoint | undefined {
  return fundingSeriesOf(funding, asset)?.at(-1)
}

/** 顶栏「近 24 小时 N 次 · 最大单笔」的数据：从最新一批爆仓单按 24 小时窗口算。 */
export function verdictCountsIn24h(
  orders: readonly Readonly<{ createdAt: string; volUsd: number }>[] | undefined,
  nowMs: number = Date.now()
): Readonly<{ count: number; maxUsd: number }> | undefined {
  if (orders === undefined) return undefined
  const since = nowMs - 24 * 60 * 60 * 1000
  const rows = orders.filter((row) => {
    const at = Date.parse(row.createdAt)
    return Number.isFinite(at) && at >= since
  })
  if (rows.length === 0) return { count: 0, maxUsd: 0 }
  return { count: rows.length, maxUsd: Math.max(...rows.map((row) => row.volUsd)) }
}

/** 测（容器）尺寸用的 0 值：首帧未量到之前不按 0 缩放，按设计基准 1:1。 */
export const DOG_DETAIL_UNMEASURED: DogDetailFit = Object.freeze({
  landscape: false, scale: 1, dw: 1080, dh: 1895, left: 0, top: 0
})

/** 热力图非零值与金额分档：60% / 88% 分位（与既有清算热力图同一把尺）。 */
export function dogDetailHeatThresholds(cells: readonly (readonly number[])[]): Readonly<{ low: number; high: number }> {
  const values = cells.flat().filter((value) => value > 0).sort((left, right) => left - right)
  const quantile = (q: number): number => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  return { low: quantile(0.6), high: quantile(0.88) }
}

/** 纵轴刻度的「好看」上界：1/2/5 × 10^k（爆仓历史柱与旧抽屉同一算法）。 */
export function dogDetailNiceCeil(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1
  const exponent = Math.floor(Math.log10(value))
  const base = 10 ** exponent
  const normalized = value / base
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return step * base
}

/** 清算地图把移动幅度写成两位小数、带符号的百分比。 */
export function formatMovePct(value: number): string {
  if (!Number.isFinite(value)) return ''
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`
}


export type DogDetailMapZone = Readonly<{ notionalUsd: number; price: number; movePct: number }>

/** 柱子三档的金额阈值（60% / 88% 分位）；没有正金额档位时返回 undefined，调用方不得拿 0 冒充阈值。 */
export function dogDetailMapThresholds(
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[]
): Readonly<{ low: number; high: number }> | undefined {
  const values = levels
    .map((level) => level.notionalUsd)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((left, right) => left - right)
  if (values.length === 0) return undefined
  const quantile = (q: number): number => values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  return { low: quantile(0.6), high: quantile(0.88) }
}

export function dogDetailMapZones(
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[],
  lastPrice: number
): Readonly<{ below?: DogDetailMapZone; above?: DogDetailMapZone }> {
  const sorted = [...levels].filter((level) => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.notionalUsd))
    .sort((left, right) => left.price - right.price)
  const nonZero = sorted.filter((level) => level.notionalUsd > 0)
  const cropped = nonZero.length === 0 ? sorted : sorted.slice(sorted.indexOf(nonZero[0]!), sorted.indexOf(nonZero[nonZero.length - 1]!) + 1)
  const zoneOf = (level: Readonly<{ price: number; notionalUsd: number }>): DogDetailMapZone => ({
    notionalUsd: level.notionalUsd,
    price: level.price,
    movePct: ((level.price - lastPrice) / lastPrice) * 100
  })
  const belowLevel = cropped.filter((level) => level.price <= lastPrice).reduce<Readonly<{ price: number; notionalUsd: number }> | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  const aboveLevel = cropped.filter((level) => level.price > lastPrice).reduce<Readonly<{ price: number; notionalUsd: number }> | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  return {
    ...(belowLevel === undefined ? {} : { below: zoneOf(belowLevel) }),
    ...(aboveLevel === undefined ? {} : { above: zoneOf(aboveLevel) })
  }
}

/** 金额轴：万 / 亿 自适应（与设计稿同一口径）。 */
export function dogDetailMoney(value: number, wan: string, yi: string): string {
  if (value >= 1e8) return `${(value / 1e8).toFixed(1)}${yi}`
  if (value >= 1e4) return `${(value / 1e4).toFixed(0)}${wan}`
  return `${Math.round(value)}`
}

