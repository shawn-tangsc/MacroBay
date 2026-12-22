import { cockpitPriceRuler, cockpitRiskReading } from '../../contracts/cockpitRisk'
import { footprintDensityPolicy } from '../../contracts/footprintDensity'
import { cockpitCardPolicy } from './cockpitCardPolicy'
import { cockpitFlowRange, cockpitRiskRange, levelAngle, percentAngle, riskSideAngle } from './cockpitDialMath'
import type { LongShortRatioResult } from '../../contracts/longShortRatio'
import type { LiquidationMapReferenceResult } from '../../contracts/liquidationMapReference'
import type { DashboardFundingRateHistoryPoint, DashboardFundingRateHistoryState } from '../../model/dashboardFundingRateHistoryModel'
import type { DashboardPositioningViewState } from '../../model/dashboardOpenInterestModel'
import type { PositioningCellState } from '../../model/dashboardPositioningSourceState'
import { ratioDomainOf } from '../positioning/positioningRatioModel'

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

/**
 * 费率这一份的源状态（与 `DashboardFundingRateHistoryState` 的 state 同字）。
 * 单独列一份是为了让卡面的填空判定有个闭集可穷举——漏一档就是又一个「全都写成未接」。
 */
export type CockpitFundingState = 'loading' | 'available' | 'partial' | 'empty' | 'unavailable'

/** 各读口 hook 的共同状态字（与 `DashboardRatioState` / `DashboardLiquidationState` 同字）。 */
export type CockpitReadState = 'idle' | 'loading' | 'available' | 'empty' | 'unavailable'

export type CockpitCardView = Readonly<{
  asset: CockpitCardAsset
  /** 「持仓名义额」这一格的可用性（与费率那一格各记各的，不合成一句）。 */
  oiCell?: PositioningCellState
  /** 持仓序列这份源的状态：`loading` 时左右表写加载中，不落「未接」。 */
  positioningState?: DashboardPositioningViewState['state']
  /** 多空比这份源的状态：`loading` / `empty` / `unavailable` 各写各的，不落「未接」。 */
  ratioState?: CockpitReadState
  /** 中表清算这份源的状态：`loading` / `empty` / `unavailable` 各写各的。 */
  liquidationState?: CockpitReadState
  /** 宿主给的行可用性（没配置 / 没启用 / 读不到）；缺省时卡面不猜，`idle` 落「未接」。 */
  ratioCell?: PositioningCellState
  liquidationCell?: PositioningCellState
  obs: Readonly<{ asOf?: string; price?: number; change24hPct?: number; /** 现价取自库快照时的快照时刻。 */ priceAsOf?: string }>
  left: Readonly<{ change24hPct?: number; angleDeg: number | null; /** 这一次实际用的量程（±）：刻度与针都按它画。 */ rangePct: number }>
  center: Readonly<{
    downPct?: number
    upPct?: number
    downAngle: number | null
    upAngle: number | null
    /** 两侧对称的量程（%）：由当天数据算，最小 ±2%。 */
    rangePct: number
    hasLiquidation: boolean
  }>
  right: Readonly<{
    notionalUsd?: number
    angleDeg: number | null
    lowUsd?: number
    highUsd?: number
    /** 持仓名义额的 24 小时变化（%）：正＝在加，负＝在减。 */
    change24hPct?: number
    /** 持仓名义额序列（卡面曲线用，采样 ≤120 点，不多发请求）。 */
    series?: readonly number[]
    /** 与 `series` 一一对应的时刻（卡面 x 轴标时间用）。 */
    seriesAt?: readonly string[]
  }>
  /**
   * 费率这一格：**读数与状态分开**（2026-12-15）。
   *
   * 原来只有 `ratePercent8h`，所有情况都落到「未接」——读到了确实没有、还没读到、
   * 这一格没启用、那个源没启用，在卡面上是同一句话，读者分不出该改什么（质量红线「没有与拿不到必须区分」）。
   */
  funding: Readonly<{
    ratePercent8h: number | null
    /** 费率这一份的源状态（宿主给，卡片不猜）。 */
    state?: CockpitFundingState
    /** 这一格的可用性：没配置 / 没启用 / 读不到 / 可用。 */
    cell?: PositioningCellState
    /** 整份可用、但当前资产那一腿没有点（单币种空）。 */
    assetEmpty?: boolean
    /** 这一格没启用的原因是**源**没启用（不是格关掉）。 */
    sourceOff?: boolean
  }>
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
  /** 观测时间：持仓序列末点折叠后的时刻（`pointAt`），不是清算地图的读取时刻——两件事。 */
  observedAt?: string
  /**
   * 源侧给的 24 小时持仓变化 %（`change.h24Pct`）。宿主有就用它：
   * 24h 窗口正好 96 个点时，序列里没有「96 格之前」那一点，自己算永远算不出来——
   * 真机上左表因此一直写「未接」，而右侧名义额明明有数（2026-12-09）。
   */
  change24hPct?: number
  notionalSeries?: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]
  fundingSeries?: readonly DashboardFundingRateHistoryPoint[]
  /** 费率这一份的源状态：`loading / available / partial / empty / unavailable`，宿主原样给。 */
  fundingState?: CockpitFundingState
  positioningState?: DashboardPositioningViewState['state']
  ratioState?: CockpitReadState
  liquidationState?: CockpitReadState
  ratioCell?: PositioningCellState
  liquidationCell?: PositioningCellState
  /**
   * 两格的可用性（`projectPositioningCells` 的投影）：格关了 / 源关了 / 没配置 / 读不到。
   * 判定不在卡面里重算——页面已经按「未配置 → 未启用 → 读不到」判过一次。
   */
  cells?: Readonly<{
    oi?: PositioningCellState
    funding?: PositioningCellState
    /** 这一格绑的是哪个源（`source-disabled` 才有）：只用来区分「格关」与「源关」。 */
    sources?: Readonly<{ oi?: string; funding?: string }>
  }>
  ratio?: Extract<LongShortRatioResult, { state: 'available' }>
  liquidation?: Extract<LiquidationMapReferenceResult, { state: 'available' }>
  /**
   * **实时现价**，与子鼠卡同一份：`useCrossAssetObservation().snapshot.quotes[asset].price`。
   *
   * 用户 2026-12-09：卡面现价 49,214 是清算快照的 `lastPrice`（最多差 5 小时），而子鼠卡是实时的
   * 50,649.9——差一千多点。清算快照的价只够算「档位离现价多远」，不能当现价显示。
   */
  quote?: Readonly<{ price: number }>
}>

// 量程与角度各住在自己的模块里（本文件已到体积线）；这里只做转出，老调用点不用改。
export { cockpitCardPolicy } from './cockpitCardPolicy'
export { cockpitRiskRange, levelAngle, percentAngle, riskSideAngle } from './cockpitDialMath'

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
  ratio?: Readonly<{ state: Readonly<{ state: CockpitReadState }> & Partial<Readonly<{ result: Extract<LongShortRatioResult, { state: 'available' }> }>> }>
  liquidation?: Readonly<{ state: Readonly<{ state: CockpitReadState }> & Partial<Readonly<{ result: Extract<LiquidationMapReferenceResult, { state: 'available' }> }>> }>
  ratioCell?: PositioningCellState
  liquidationCell?: PositioningCellState
  /** 实时现价（子鼠卡同一份行情快照）；没有就写未接，不拿清算快照的旧价顶替。 */
  quote?: Readonly<{ price: number }>
  /** 两格的可用性（`projectPositioningCells` 的投影）；判定不在这里重算。 */
  cells?: Readonly<{
    oi?: PositioningCellState
    funding?: PositioningCellState
    sources?: Readonly<{ oi?: string; funding?: string }>
  }>
}>): CockpitCardInputs {
  const { asset } = from
  const observedAt = from.positioning?.state === 'available'
    ? from.positioning.pointAt ?? from.positioning.newestReadingAt
    : undefined
  const change24hPct = from.positioning?.state === 'available'
    ? (asset === 'eth' ? from.positioning.changeEth?.h24Pct : from.positioning.changeBtc?.h24Pct)
    : undefined
  /**
   * 序列一律按时间**升序**（用户 2026-12-11：走势图左 21:30、右 21:15，时间反了）。
   * 排序放在取输入这一处：曲线、x 轴首末时刻、「最新一点/最旧一点」都从这里出去，
   * 谁都不许假定来源顺序——来源一换方向，卡面就会把最老的一点当现值。
   */
  const positioningSeries = from.positioning?.state === 'available'
    ? [...(asset === 'eth' ? from.positioning.eth : from.positioning.btc)]
      .sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt))
    : undefined
  const fundingSeries = from.funding?.state === 'available' || from.funding?.state === 'partial'
    ? (asset === 'eth' ? from.funding.eth : from.funding.btc)
    : undefined
  const ratio = from.ratio?.state.state === 'available' ? from.ratio.state.result : undefined
  const liquidation = from.liquidation?.state.state === 'available' ? from.liquidation.state.result : undefined
  /**
   * 清算档位必须与**当前资产**同源（2026-12-10 真机：现价 1,520（ETH）配了 BTC 的档位，
   * 中表算出上方 +2746.05%）。快照自带 `asset`，对不上就整份不用——宁可写未接，不给一个跨资产的距离。
   */
  const matchingLiquidation = liquidation !== undefined && liquidation.asset === asset ? liquidation : undefined
  const quote = from.quote !== undefined && Number.isFinite(from.quote.price) && from.quote.price > 0
    ? Object.freeze({ price: from.quote.price })
    : undefined
  return {
    asset,
    ...(observedAt === undefined ? {} : { observedAt }),
    ...(change24hPct === undefined || !Number.isFinite(change24hPct) ? {} : { change24hPct }),
    ...(positioningSeries === undefined ? {} : { notionalSeries: positioningSeries }),
    ...(fundingSeries === undefined ? {} : { fundingSeries }),
    ...(from.funding === undefined ? {} : { fundingState: from.funding.state }),
    ...(from.positioning === undefined ? {} : { positioningState: from.positioning.state }),
    ...(from.ratio === undefined ? {} : { ratioState: from.ratio.state.state }),
    ...(from.liquidation === undefined ? {} : { liquidationState: from.liquidation.state.state }),
    ...(from.ratioCell === undefined ? {} : { ratioCell: from.ratioCell }),
    ...(from.liquidationCell === undefined ? {} : { liquidationCell: from.liquidationCell }),
    ...(from.cells === undefined ? {} : { cells: from.cells }),
    ...(ratio === undefined ? {} : { ratio }),
    ...(matchingLiquidation === undefined ? {} : { liquidation: matchingLiquidation }),
    ...(quote === undefined ? {} : { quote })
  }
}

export function cockpitCardView(inputs: CockpitCardInputs): CockpitCardView {
  const notional = (inputs.notionalSeries ?? []).filter((point) => Number.isFinite(point.notionalUsd) && point.notionalUsd > 0)
  const latest = notional.at(-1)
  const dayAgo = notional.at(-(cockpitCardPolicy.barsPerDay + 1))
  // 源侧那份 24h 变化优先；没有才退回序列首末（96 格之前），两种都是真实读数，不互相冒充。
  const seriesChange24hPct = latest !== undefined && dayAgo !== undefined && dayAgo.notionalUsd > 0
    ? ((latest.notionalUsd - dayAgo.notionalUsd) / dayAgo.notionalUsd) * 100
    : undefined
  const change24hPct = inputs.change24hPct !== undefined && Number.isFinite(inputs.change24hPct)
    ? inputs.change24hPct
    : seriesChange24hPct

  /**
   * 显示与量距的**唯一现价**：实时行情那份。清算快照的 `lastPrice` 不再出现在任何读数里
   * （它只描述「采集那一刻」，与现价差过几小时；2026-12-09 用户看到卡面 49,214 对子鼠 50,649.9）。
   * 行情没读到就没有现价：OBS 少一段、中表与本尺写未接，不拿旧价冒充实时价。
   */
  /**
   * 现价**三级回退**（用户 2026-12-14：「websocket 没了就接本地库」）：
   * ① 实时行情；② 库里最后一份清算快照的 `lastPrice`（**标明时刻**）；③ 都没有才写未接。
   * ② 这一级是「库里那份」，不是「拿旧价冒充当前」——所以必须带 `priceAsOf` 标出来。
   */
  const quotePrice = inputs.quote?.price
  const snapshotPrice = inputs.liquidation?.lastPrice
  const price = quotePrice ?? snapshotPrice
  /** 现价取自库快照时，那份快照的时刻。 */
  const priceAsOf = quotePrice === undefined && snapshotPrice !== undefined ? inputs.liquidation?.asOf : undefined
  const risk = inputs.liquidation === undefined ? undefined : cockpitRiskReading({
    asset: inputs.asset,
    markPrice: price,
    levels: inputs.liquidation.levels,
    bandWidth: footprintDensityPolicy.bandWidth[inputs.asset]
  })
  /**
   * 价位尺**只要有一条现价就画**（2026-12-09 真机）：轨、刻度、现价那面旗不依赖清算档位，
   * 缺档位只缺那两面清算旗。以前 `risk` 一没有（清算层没开、档位不到两条）整条尺就整块消失，
   * 读者看到的是「底部空着」，而不是「清算那两面旗没到」。
   */
  /**
   * 价位尺只要**有一面旗**就画（2026-12-12：行情快照没到时整条尺消失，用户以为卡坏了）。
   * 现价旗缺席时仍画轨、刻度与两面清算旗；量程取现有旗的内容范围 ±10%。
   */
  const ruler = cockpitPriceRuler({
    ...(price === undefined ? {} : { price }),
    ...(risk?.nearBandHighPrice === undefined ? {} : { bandPrice: risk.nearBandHighPrice }),
    ...(risk?.overheadPrice === undefined ? {} : { overheadPrice: risk.overheadPrice })
  })

  /**
   * 两条距离是**我们自己算的派生值**（分母现价、分子带近侧边）：正确性由公式与用例保证，
   * 不在运行时按「看起来不合理」丢弃源值（用户 2026-12-11 更正：源值一律视为正确）。
   */
  const safeDistancePct = risk?.distancePct
  const safeOverheadPct = risk?.overheadPct
  const bothSides = safeDistancePct !== undefined && safeOverheadPct !== undefined
  // 量程按当天的数据自适应：写死 ±2% 时 −2.49% 会被钳在端点（用户 2026-12-10：像「绝对安全」）。
  const riskRangePct = cockpitRiskRange(safeDistancePct, safeOverheadPct)
  const levels = notional.map((point) => point.notionalUsd)
  const safeSeries = notional
  const ratioLatest = (series: 'topPositions' | 'topAccounts' | 'allAccounts'): number | undefined =>
    inputs.ratio?.points[series].at(-1)?.ratio

  return Object.freeze({
    asset: inputs.asset,
    ...(inputs.cells?.oi === undefined ? {} : { oiCell: inputs.cells.oi }),
    ...(inputs.positioningState === undefined ? {} : { positioningState: inputs.positioningState }),
    ...(inputs.ratioState === undefined ? {} : { ratioState: inputs.ratioState }),
    ...(inputs.liquidationState === undefined ? {} : { liquidationState: inputs.liquidationState }),
    ...(inputs.ratioCell === undefined ? {} : { ratioCell: inputs.ratioCell }),
    ...(inputs.liquidationCell === undefined ? {} : { liquidationCell: inputs.liquidationCell }),
    obs: Object.freeze({
      ...(inputs.observedAt === undefined ? {} : { asOf: inputs.observedAt }),
      ...(price === undefined ? {} : { price }),
      ...(priceAsOf === undefined ? {} : { priceAsOf }),
      ...(change24hPct === undefined ? {} : { change24hPct })
    }),
    left: Object.freeze({
      ...(change24hPct === undefined ? {} : { change24hPct }),
      /** 这一次实际用的量程（±），刻度数字与针角都按它画。 */
      rangePct: cockpitFlowRange(change24hPct),
      angleDeg: percentAngle(change24hPct, cockpitFlowRange(change24hPct))
    }),
    /**
     * 中表：**两条读数必须同时成立**（2026-12-10 真机：读数窗同时写「未接」和 `+2746.05%`，
     * 读者看到的是自相矛盾）。缺任何一条就整窗写「未接」、两根针都藏——
     * 「上方 +x% 下方未接」这种半截数不显示，要显示就两边都有。
     */
    center: Object.freeze({
      ...(bothSides ? { downPct: safeDistancePct!, upPct: safeOverheadPct! } : {}),
      downAngle: bothSides ? riskSideAngle(-Math.abs(safeDistancePct!), riskRangePct) : null,
      upAngle: bothSides ? riskSideAngle(Math.abs(safeOverheadPct!), riskRangePct) : null,
      /** 这一次实际用的量程（两侧对称）：针与刻度都按它画，读者据此判断「顶到端点是真到端」。 */
      rangePct: riskRangePct,
      hasLiquidation: bothSides
    }),
    right: Object.freeze({
      ...(latest === undefined ? {} : { notionalUsd: latest.notionalUsd }),
      angleDeg: levelAngle(latest?.notionalUsd, levels),
      ...(levels.length < 2 ? {} : { lowUsd: Math.min(...levels), highUsd: Math.max(...levels) }),
      // 持仓名义额的 **24 小时变化**（ΔOI）：判断「增还是减」要它，只有存量读不出方向。
      ...(seriesChange24hPct === undefined ? {} : { change24hPct: seriesChange24hPct }),
      // 卡面曲线用**持仓名义额**（用户三次要求：不要多空比三条线）。
      ...(safeSeries.length === 0 ? {} : {
        series: sampleSeries(safeSeries.map((point) => point.notionalUsd), 120),
        seriesAt: sampleTimes(safeSeries, 120)
      })
    }),
    funding: Object.freeze({
      ratePercent8h: inputs.fundingSeries?.at(-1)?.ratePercent ?? null,
      ...(inputs.fundingState === undefined ? {} : { state: inputs.fundingState }),
      ...(inputs.cells?.funding === undefined ? {} : { cell: inputs.cells.funding }),
      // 单币种空：整份是 partial，但**这个资产**一腿没给——与「整份都读不到」不是一件事。
      ...(inputs.fundingState === 'partial' && inputs.fundingSeries === undefined ? { assetEmpty: true } : {}),
      ...(inputs.cells?.funding === 'disabled' && inputs.cells.sources?.funding !== undefined ? { sourceOff: true } : {})
    }),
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
        ...(ruler.price === undefined ? [] : [{ key: 'price' as const, price: ruler.price }]),
        ...(risk?.overheadPrice === undefined ? [] : [{ key: 'overhead' as const, price: risk.overheadPrice }])
      ])
    })
  })
}





/**
 * 三条线画**宿主的整个 7 天窗口**（原型就是 168 个点）。曾截成末 60 点：卡面那张图的横轴
 * 就只代表 15 小时，「近 7 天」的读法没了，曲线上方也空掉大半（2026-12-09 真机）。
 */
function sampleTimes(points: readonly Readonly<{ observedAt: string }>[], limit: number): readonly string[] {
  if (points.length <= limit) return points.map((point) => point.observedAt)
  const step = (points.length - 1) / (limit - 1)
  return Array.from({ length: limit }, (_, index) => points[Math.round(index * step)]!.observedAt)
}

function sampleSeries(values: readonly number[], limit: number): readonly number[] {
  if (values.length <= limit) return values
  const step = (values.length - 1) / (limit - 1)
  return Array.from({ length: limit }, (_, index) => values[Math.round(index * step)]!)
}

function ratioSeriesOf(ratio: CockpitCardInputs['ratio']): CockpitCardView['ratios']['series'] {
  if (ratio === undefined) return null
  const take = (series: 'topPositions' | 'topAccounts' | 'allAccounts'): readonly number[] =>
    ratio.points[series].map((point) => point.ratio)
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
 * 渲染层抽到 `cockpitCardRender.ts`（体积门限）：这里继续导出，老调用点一行都不用改。
 * 三个名字都是「view/数值 → 读者看的东西」，与数据派生不同层，分开放也不影响谁读谁。
 */
export { cockpitRenderFromView, ratioGridOf, significantPercent } from './cockpitCardRender'
