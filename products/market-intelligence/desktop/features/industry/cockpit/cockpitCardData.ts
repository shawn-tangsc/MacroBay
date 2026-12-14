import { cockpitPriceRuler, cockpitRiskReading } from '../../../../contracts/cockpitRisk'
import { footprintDensityPolicy } from '../../../../contracts/footprintDensity'
import { cockpitCardPolicy } from './cockpitCardPolicy'
import { cockpitFlowRange, cockpitRiskRange, levelAngle, percentAngle, riskSideAngle } from './cockpitDialMath'
import type { LongShortRatioResult } from '../../../../contracts/longShortRatio'
import type { LiquidationMapReferenceResult } from '../../../../contracts/liquidationMapReference'
import type { DashboardFundingRateHistoryPoint, DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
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

export type CockpitCardView = Readonly<{
  asset: CockpitCardAsset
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
  ratio?: Readonly<{ state: Readonly<{ state: string }> & Partial<Readonly<{ result: Extract<LongShortRatioResult, { state: 'available' }> }>> }>
  liquidation?: Readonly<{ state: Readonly<{ state: string }> & Partial<Readonly<{ result: Extract<LiquidationMapReferenceResult, { state: 'available' }> }>> }>
  /** 实时现价（子鼠卡同一份行情快照）；没有就写未接，不拿清算快照的旧价顶替。 */
  quote?: Readonly<{ price: number }>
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
  /**
   * 卡头 OBS 行：`OBS <时刻> · <币种> <现价> · 24h <涨跌>`（v13-final 第二行）。
   *
   * 三段**各自独立**：缺哪段省哪段，全缺才写一次「未接」。以前任何一段缺就整行退化，
   * 于是有数据时这一行也是空的（2026-12-09 真机）。`OBS` 三个字母走文案键，不写字面量。
   */
  const obsParts: string[] = []
  const obsPrefix = text.obsPrefix
  if (view.obs.asOf !== undefined && formatTime !== undefined && obsPrefix !== undefined) {
    obsParts.push(`${obsPrefix} ${formatTime(view.obs.asOf, 'minute')}`)
  }
  if (view.obs.price !== undefined) {
    // 币种与现价是同一段：只给币种没有价格，读者会拿它当「价格没变」。
    const pair = view.asset === 'eth' ? 'ETHUSDT' : 'BTCUSDT'
    obsParts.push(`${pair} ${Math.round(view.obs.price).toLocaleString('en-US')}`)
  }
  if (view.obs.change24hPct !== undefined) {
    obsParts.push(`24h ${view.obs.change24hPct < 0 ? '−' : '+'}${Math.abs(view.obs.change24hPct).toFixed(1)}%`)
  }
  const funding = view.funding.ratePercent8h
  const notConnected = text.notConnected
  const ratioAxis = view.ratios.series === null
    ? null
    : ratioGridOf([...view.ratios.series.topPositions, ...view.ratios.series.topAccounts, ...view.ratios.series.allAccounts])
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
    ...(view.obs.asOf === undefined ? {} : { obsAsOf: view.obs.asOf }),
    // 费率按**有效数字**印：4 位小数会把 −0.0042% 压成 0.0000%（2026-12-09 真机）。
    /*
     * `ratePercent` **已经是百分数**：同一份数据页面那边用 `formatRate(v) = v.toFixed(4) + '%'`（不乘 100），
     * 显示 +0.0043% 是对的；卡面这里再乘一次 100 就成了 +0.4341%（用户 2026-12-09 报的 100 倍差）。
     * 以页面那个格式化器为准，卡面不再乘。
     */
    fund: funding === null ? notConnected : `${funding < 0 ? '−' : '+'}${significantPercent(funding)}%`,
    fundNegative: funding !== null && funding < 0,
    lv1: view.left.change24hPct === undefined ? notConnected : `${view.left.change24hPct < 0 ? '−' : '+'}${Math.abs(view.left.change24hPct).toFixed(2)}%`,
    // 未接时**每块只出现一次**：主读数写「未接」，副行藏起来（不写空串，也不留着美术层的示例值）。
    /*
     * 副行只给方向词（用户 2026-12-09：「流入 · 爆仓 未接」读起来像爆仓坏了）。
     * 爆仓倍数这个字段**没有数据源**，不是读失败，所以整段不占位、也不写「未接」。
     */
    lv2: view.left.change24hPct === undefined
      ? ''
      : view.left.change24hPct > 0
        ? (text.flowIn ?? '')
        : view.left.change24hPct < 0 ? (text.flowOut ?? '') : (text.flowFlat ?? ''),
    lv2Hidden: view.left.change24hPct === undefined,
    rv1: view.right.notionalUsd === undefined ? notConnected
      : view.right.notionalUsd >= 1e9 ? `$${(view.right.notionalUsd / 1e9).toFixed(2)}B` : `$${Math.round(view.right.notionalUsd).toLocaleString('en-US')}`,
    // 持仓副行＝**24h 变化**（ΔOI，带正负号）：只有存量数时读者判不出「在加还是在减」；
    // 取不到变化就写「未接」，不许退回只留存量、也不许写 0（2026-12-09）。
    rv2: view.right.change24hPct === undefined
      ? notConnected
      : `${text.deltaWindow} ${view.right.change24hPct < 0 ? '−' : '+'}${Math.abs(view.right.change24hPct).toFixed(2)}%`,
    rv2Hidden: view.right.notionalUsd === undefined,
    rv2Delta: view.right.change24hPct === undefined || view.right.change24hPct === 0
      ? 'none'
      : view.right.change24hPct > 0 ? 'up' : 'down',
    // 现价取自库快照时，把那份快照的时刻标在**中表标题旁**（读数窗太小，放不下第三行）。
    dataAsOf: view.obs.priceAsOf === undefined || formatTime === undefined || text.snapshotAsOf === undefined
      ? undefined
      : text.snapshotAsOf.replace('{time}', formatTime(view.obs.priceAsOf, 'minute')),
    // 中表读数窗两行各一次；**没有任何清算数据时只写一行「未接」**，不重复两行（2026-12-09 真机）。
    mv1: view.center.downPct === undefined ? notConnected : `−${Math.abs(view.center.downPct).toFixed(2)}%`,
    mv2: view.center.upPct === undefined ? '' : `+${Math.abs(view.center.upPct).toFixed(2)}%`,
    mv2Hidden: view.center.upPct === undefined,
    hasLiquidation: view.center.hasLiquidation,
    leftAngle: view.left.angleDeg,
    leftRangePct: view.left.rangePct,
    rightAngle: view.right.angleDeg,
    downAngle: view.center.downAngle,
    upAngle: view.center.upAngle,
    ratios: {
      topAccounts: view.ratios.topAccounts === null ? notConnected : view.ratios.topAccounts.toFixed(2),
      allAccounts: view.ratios.allAccounts === null ? notConnected : view.ratios.allAccounts.toFixed(2),
      topPositions: view.ratios.topPositions === null ? notConnected : view.ratios.topPositions.toFixed(2)
    },
    // y 轴口径与页面那张图**同一个规则**（分位定界、含 1.0、两端留白），所以参考线落在
    // 同一条 1.0/3.09/5.51 上，曲线也铺满绘图区；不再是写死的 1–5.6 把真实数据挤在底部。
    rightSeries: view.right.series ?? null,
    // 走势图的横轴是**时间**（用户 2026-12-09：现在标的 49,000/49,500 是价位，跑错了）。
    rightSeriesLabels: view.right.seriesAt === undefined || view.right.seriesAt.length < 2
      ? null
      : [0, Math.floor((view.right.seriesAt.length - 1) / 2), view.right.seriesAt.length - 1]
          .map((index) => formatTime?.(view.right.seriesAt![index]!, 'minute') ?? ''),
    series: view.ratios.series === null || ratioAxis === null ? null : {
      topPositions: view.ratios.series.topPositions,
      topAccounts: view.ratios.series.topAccounts,
      allAccounts: view.ratios.series.allAccounts,
      v0: ratioAxis.minimum, v1: ratioAxis.maximum, grid: ratioAxis.grid
    },
    rail: view.rail === null ? null : {
      minimum: view.rail.minimum, maximum: view.rail.maximum,
      tickFrom: Math.ceil(view.rail.minimum / view.rail.step) * view.rail.step, tickTo: view.rail.maximum,
      step: view.rail.step, flags: view.rail.flags
    }
  }
}


/**
 * 4 位有效数字的百分数：0.0042 → 0.0042，0.000178 → 0.000178，真 0 才写 0。
 *
 * 取到 4 位有效数字之后**剥掉尾部多余的 0**，但至少留一位小数（`+0.001100%` 应印 `+0.0011%`）。
 * 尾零不是精度，是「这个数没取够位」的假象：`.0011` 与 `.001100` 是同一个数，读起来却差一个量级。
 */
export function significantPercent(value: number, digits = 4): string {
  const absolute = Math.abs(value)
  if (absolute === 0) return '0'
  const exponent = Math.floor(Math.log10(absolute))
  const decimals = Math.max(0, digits - 1 - exponent)
  const fixed = absolute.toFixed(Math.min(decimals, 10))
  if (!fixed.includes('.')) return fixed
  const trimmed = fixed.replace(/0+$/, '')
  return trimmed.endsWith('.') ? `${trimmed}0` : trimmed
}


/**
 * 卡面多空比图的 y 轴（2026-12-09）。
 *
 * 与页面 `PositioningChart` 同一个口径：域由 `ratioDomainOf` 按分位定界、必定含 1.0。
 * 参考线挑法照页面那条 14px 规则——**1.0 平衡线先占位、永远保留**，再按「上界 / 中点 / 下界」
 * 依次放，挤不下就丢掉那一档。页面给的是 1.0/3.09/5.51，卡面就是对得上的那三条，
 * 曲线也铺满绘图区，不再掉在底部。
 *
 * 返回的 `grid` 是值（画横线用），`minimum/maximum` 是 y 轴两端。
 */
export function ratioGridOf(values: readonly number[], plotHeight = 168): Readonly<{
  minimum: number
  maximum: number
  grid: readonly number[]
}> {
  const domain = ratioDomainOf(values)
  const minimum = domain.minimum
  const maximum = domain.maximum
  const span = maximum - minimum
  if (!(span > 0)) return Object.freeze({ minimum: 1, maximum: 2, grid: Object.freeze([1]) })
  const yOf = (value: number): number => ((maximum - value) / span) * plotHeight
  const kept: number[] = [1]
  for (const candidate of [maximum, (maximum + minimum) / 2, minimum]) {
    if (kept.every((placed) => Math.abs(yOf(placed) - yOf(candidate)) >= 14)) kept.push(candidate)
  }
  return Object.freeze({ minimum, maximum, grid: Object.freeze(kept.sort((left, right) => right - left)) })
}
