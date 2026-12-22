/**
 * view → 渲染描述（2026-12-08 第二笔，2026-12-15 从 `cockpitCardData.ts` 抽出）。
 *
 * 这一层只做映射：哪一段能读、哪一段读不到，由 `cockpitCardData.ts` 的 `cockpitCardView` 决定；
 * 读不到的段一律映射成文案表里的那一句，**不沿用旧数、不写 0**。
 *
 * 为什么单独一份：`cockpitCardData.ts` 已经贴到体积门限（500 行），填空与排版再往里长，
 * 下一次改动就只能跳过门禁——那是把「有门禁」变成「门禁可以跳」。
 */
import type { CockpitCardRender } from './cockpitCardApply'
import type { CockpitCardText } from './cockpitText'
import type { CockpitCardView } from './cockpitCardData'
import type { PositioningCellState } from '../../model/dashboardPositioningSourceState'
import { ratioDomainOf } from '../positioning/positioningRatioModel'

/** 卡面渲染需要的文案子集：**精确必需**，没有 `Partial`——漏传在编译期就红，不靠 `??` 把三种事实兜成一句。 */
export type CockpitCardRenderText = Pick<CockpitCardText,
  | 'notConnected' | 'cellMissing' | 'cellDisabled'
  | 'liquidationLoading' | 'fundingSourceName' | 'sourceDisabled'
  | 'obsPrefix' | 'deltaWindow' | 'snapshotAsOf'
  | 'title' | 'dialFlow' | 'dialRisk' | 'dialRemaining' | 'funding'
  | 'ratios' | 'ratioTopAccounts' | 'ratioAllAccounts' | 'ratioTopPositions'
  | 'flowIn' | 'flowOut' | 'flowFlat'> & Readonly<{
    /** 平台通用状态词（`useStateViewText()` 解析，包内不复制句子）。 */
    stateLoading: string
    stateError: string
    stateEmpty: string
  }>

/** 三个格子状态各说各的词：没配置 / 未启用 / 读取失败，谁也不许退回「未接」。 */
type CellNoteText = Pick<CockpitCardRenderText, 'cellMissing' | 'cellDisabled' | 'stateError'>

function cellNoteOf(cell: PositioningCellState | undefined, text: CellNoteText): string | undefined {
  if (cell === 'missing') return text.cellMissing
  if (cell === 'disabled') return text.cellDisabled
  if (cell === 'unreadable') return text.stateError
  return undefined
}

/**
 * 费率那一格的填空：**先格、后源**（格不能用时，源读到什么都无关）。
 *
 * 返回 `undefined` 表示「这一格该显示数字」，返回句子表示「这一格显示这句话」。
 * `partial` 与 `available` 的区别只在「这个资产有没有点」：整份可用但当前资产那一腿没给，
 * 是这一资产没读到（`notConnected`），不是整份读失败。
 */
function legNoteOf(
  leg: CockpitCardView['funding'],
  // 精确必需：缺键编译期红，不靠 `??` 退回「未接」。
  text: Pick<CockpitCardRenderText, 'notConnected' | 'cellMissing' | 'cellDisabled' | 'stateLoading' | 'stateError' | 'stateEmpty'>
): string | undefined {
  const cell = cellNoteOf(leg.cell, text)
  if (cell !== undefined) return cell
  // 宿主没给这份状态（老调用点只给序列）：有数就显示数字，没数才是「未接」。缺状态不等于读不到。
  if (leg.state === undefined) return leg.ratePercent8h === null ? text.notConnected : undefined
  if (leg.state === 'loading') return text.stateLoading
  // 读到了、这段时间确实没有结算点：与「拿不到」分开，缺文案同样不许退回「未接」。
  if (leg.state === 'empty') return text.stateEmpty
  if (leg.state === 'available' || leg.state === 'partial') {
    return leg.assetEmpty === true ? text.stateEmpty : undefined
  }
  // 真读失败：与「未接」（没有这条源 / 没接上）分开，写「没读到」。
  return text.stateError
}

/**
 * view → 渲染描述（2026-12-08 第二笔）：卡面从「定稿冻结值」换成**实时值**。
 *
 * 只做映射，不做判定：哪一段能读、哪一段读不到，由 `cockpitCardView` 决定；
 * 读不到的段这里一律映射成 `text.notConnected` 与 `angle: null`（指针隐藏），**不沿用旧数、不写 0**。
 */
export function cockpitRenderFromView(
  view: CockpitCardView,
  text: CockpitCardRenderText,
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
  /**
   * 费率那一格写什么（2026-12-15）：先看**这一格能不能用**（没配置 / 没启用 / 没读到），
   * 再看这份源读到什么（正在读 / 确实没有 / 拿不到），最后才是数字。
   * 「没有」与「拿不到」不许合成一句——读者据此决定是去开开关，还是明天再看。
   */
  const fundingNote = legNoteOf(view.funding, text)
  /**
   * 各槽位的状态词（2026-12-22）：读取中 / 确实为空 / 读失败各说各的，
   * 不许在数据还没回来时落「未接」或「没读到」。`idle`（没启用/没开始读）留给调用点按「未接」处理。
   */
  const stateNoteOf = (
    state: 'idle' | 'loading' | 'available' | 'empty' | 'unavailable' | undefined
  ): string | undefined =>
    state === 'loading' ? text.stateLoading
      : state === 'empty' ? text.stateEmpty
        : state === 'unavailable' ? text.stateError
          : undefined
  const oiStateNote = stateNoteOf(view.positioningState)
  const ratioCellNote = cellNoteOf(view.ratioCell, text)
  const liquidationCellNote = cellNoteOf(view.liquidationCell, text)
  const anyLoading = view.positioningState === 'loading'
    || view.funding.state === 'loading'
    || view.ratioState === 'loading'
    || view.liquidationState === 'loading'
  const ratioNote = ratioCellNote ?? stateNoteOf(view.ratioState) ?? (
    view.ratioCell !== undefined && (view.ratioState === 'idle' || view.ratioState === undefined)
      ? text.stateLoading
      : view.ratioState === 'idle' && anyLoading ? text.stateLoading : undefined
  )
  const liquidationNote = liquidationCellNote
    ?? (view.liquidationState === 'loading' ? text.liquidationLoading : stateNoteOf(view.liquidationState))
    ?? (view.liquidationCell !== undefined && (view.liquidationState === 'idle' || view.liquidationState === undefined)
      ? text.stateLoading
      : view.liquidationState === 'idle' && anyLoading ? text.stateLoading : undefined)
  /**
   * 「这一格没启用」时**点名是哪个源**（用户 2026-11-11 现场：格开着、源关着，卡只会说「读不到」）。
   * 短词进格位（一格只有几个字宽），整句进 OBS 行——那里放得下。
   */
  const sourceOffNote = view.funding.sourceOff === true && text.sourceDisabled !== undefined
    ? text.sourceDisabled.replace('{source}', text.fundingSourceName ?? '')
    : undefined
  /** 持仓那一格同理：格关了 / 源关了时写「未启用」，不写「未接」（那是「读失败」的说法）。 */
  const oiNote = cellNoteOf(view.oiCell, text) ?? oiStateNote
  const confirmedConfigNote = [fundingNote, oiNote, ratioNote, liquidationNote]
    .find((note) => note === text.cellMissing || note === text.cellDisabled)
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
    obs: obsParts.length === 0
      ? (sourceOffNote ?? confirmedConfigNote
        ?? (anyLoading ? text.stateLoading : (fundingNote ?? oiNote ?? ratioNote ?? liquidationNote)) ?? notConnected)
      : obsParts.join(' · '),
    ...(view.obs.asOf === undefined ? {} : { obsAsOf: view.obs.asOf }),
    // 费率按**有效数字**印：4 位小数会把 −0.0042% 压成 0.0000%（2026-12-09 真机）。
    /*
     * `ratePercent` **已经是百分数**：同一份数据页面那边用 `formatRate(v) = v.toFixed(4) + '%'`（不乘 100），
     * 显示 +0.0043% 是对的；卡面这里再乘一次 100 就成了 +0.4341%（用户 2026-12-09 报的 100 倍差）。
     * 以页面那个格式化器为准，卡面不再乘。
     */
    fund: fundingNote ?? (funding === null ? notConnected : `${funding < 0 ? '−' : '+'}${significantPercent(funding)}%`),
    // 状态词不是数值：不着正负色，写值那步改用 `ck-muted`。
    fundMuted: fundingNote !== undefined,
    // 状态词不是负数，别给它染红：只有真读数才带符号色。
    fundNegative: fundingNote === undefined && funding !== null && funding < 0,
    lv1: oiNote ?? (view.left.change24hPct === undefined ? notConnected : `${view.left.change24hPct < 0 ? '−' : '+'}${Math.abs(view.left.change24hPct).toFixed(2)}%`),
    lv1Muted: oiNote !== undefined || view.left.change24hPct === undefined,
    // 未接时**每块只出现一次**：主读数写「未接」，副行藏起来（不写空串，也不留着美术层的示例值）。
    /*
     * 副行只给方向词（用户 2026-12-09：「流入 · 爆仓 未接」读起来像爆仓坏了）。
     * 爆仓倍数这个字段**没有数据源**，不是读失败，所以整段不占位、也不写「未接」。
     */
    lv2: oiNote !== undefined || view.left.change24hPct === undefined
      ? ''
      : view.left.change24hPct > 0
        ? (text.flowIn ?? '')
        : view.left.change24hPct < 0 ? (text.flowOut ?? '') : (text.flowFlat ?? ''),
    lv2Hidden: oiNote !== undefined || view.left.change24hPct === undefined,
    rv1: oiNote ?? (view.right.notionalUsd === undefined ? notConnected
      : view.right.notionalUsd >= 1e9 ? `$${(view.right.notionalUsd / 1e9).toFixed(2)}B` : `$${Math.round(view.right.notionalUsd).toLocaleString('en-US')}`),
    rv1Muted: oiNote !== undefined || view.right.notionalUsd === undefined,
    // 持仓副行＝**24h 变化**（ΔOI，带正负号）：只有存量数时读者判不出「在加还是在减」；
    // 取不到变化就写「未接」，不许退回只留存量、也不许写 0（2026-12-09）。
    rv2: oiNote !== undefined ? '' : view.right.change24hPct === undefined
      ? notConnected
      : `${text.deltaWindow} ${view.right.change24hPct < 0 ? '−' : '+'}${Math.abs(view.right.change24hPct).toFixed(2)}%`,
    rv2Hidden: oiNote !== undefined || view.right.notionalUsd === undefined,
    rv2Delta: view.right.change24hPct === undefined || view.right.change24hPct === 0
      ? 'none'
      : view.right.change24hPct > 0 ? 'up' : 'down',
    // 现价取自库快照时，把那份快照的时刻标在**中表标题旁**（读数窗太小，放不下第三行）。
    dataAsOf: view.obs.priceAsOf === undefined || formatTime === undefined || text.snapshotAsOf === undefined
      ? undefined
      : text.snapshotAsOf.replace('{time}', formatTime(view.obs.priceAsOf, 'minute')),
    // 中表读数窗两行各一次；**没有任何清算数据时只写一行「未接」**，不重复两行（2026-12-09 真机）。
    mv1: liquidationNote ?? (view.center.downPct === undefined ? notConnected : `−${Math.abs(view.center.downPct).toFixed(2)}%`),
    mv2: liquidationNote !== undefined || view.center.upPct === undefined ? '' : `+${Math.abs(view.center.upPct).toFixed(2)}%`,
    mv2Hidden: liquidationNote !== undefined || view.center.upPct === undefined,
    hasLiquidation: liquidationNote === undefined && view.center.hasLiquidation,
    leftAngle: view.left.angleDeg,
    leftRangePct: view.left.rangePct,
    rightAngle: view.right.angleDeg,
    downAngle: liquidationNote === undefined ? view.center.downAngle : null,
    upAngle: liquidationNote === undefined ? view.center.upAngle : null,
    ratios: ratiosOf(view, text, ratioNote, notConnected),
    // y 轴口径与页面那张图**同一个规则**（分位定界、含 1.0、两端留白），所以参考线落在
    // 同一条 1.0/3.09/5.51 上，曲线也铺满绘图区；不再是写死的 1–5.6 把真实数据挤在底部。
    rightSeries: view.right.series ?? null,
    // 走势图的横轴是**时间**（用户 2026-12-09：现在标的 49,000/49,500 是价位，跑错了）。
    rightSeriesLabels: view.right.seriesAt === undefined || view.right.seriesAt.length < 2
      ? null
      : [0, Math.floor((view.right.seriesAt.length - 1) / 2), view.right.seriesAt.length - 1]
          .map((index) => formatTime?.(view.right.seriesAt![index]!, 'minute') ?? ''),
    series: ratioNote !== undefined || view.ratios.series === null || ratioAxis === null ? null : {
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
 * 多空比图例：可用时三数照常；三项都不可用时整条图例只写**一个**状态词（不保留三项标签、
 * 不把同一个词重复三次）；某一序列无点时只把那一位换成空态词，并用 muted 不着数值色。
 */
function ratiosOf(
  view: CockpitCardView,
  text: CockpitCardRenderText,
  ratioNote: string | undefined,
  notConnected: string
): Readonly<{
  topAccounts: string
  allAccounts: string
  topPositions: string
  wholeStatus?: string
  muted: Readonly<{ topAccounts: boolean; allAccounts: boolean; topPositions: boolean }>
}> {
  const hasAnyValue = view.ratios.topAccounts !== null
    || view.ratios.allAccounts !== null
    || view.ratios.topPositions !== null
  const wholeStatus = ratioNote
    ?? (hasAnyValue ? undefined : (view.ratioState === 'available' ? text.stateEmpty : notConnected))
  if (wholeStatus !== undefined) {
    return {
      topAccounts: wholeStatus,
      allAccounts: wholeStatus,
      topPositions: wholeStatus,
      wholeStatus,
      muted: { topAccounts: true, allAccounts: true, topPositions: true }
    }
  }
  const cell = (value: number | null): string => value === null ? text.stateEmpty : value.toFixed(2)
  return {
    topAccounts: cell(view.ratios.topAccounts),
    allAccounts: cell(view.ratios.allAccounts),
    topPositions: cell(view.ratios.topPositions),
    muted: {
      topAccounts: view.ratios.topAccounts === null,
      allAccounts: view.ratios.allAccounts === null,
      topPositions: view.ratios.topPositions === null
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
