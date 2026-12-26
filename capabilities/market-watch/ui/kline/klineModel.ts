import {
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_RETENTION_DAYS,
  USER_DRAWING_KINDS,
  type KlineQueryInput,
  type KlineQueryResult as BackendKlineQueryResult,
  type MarketKlineInterval,
  type MarketKlineSymbol
} from '../../kline/klineContracts'

export type KlineSymbol = MarketKlineSymbol
export type KlineInterval = MarketKlineInterval
export type { KlineQueryInput }

export type KlineBarValues = Readonly<{
  openMs: number
  closeMs: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  sourceId: string
}>

/** Backend will add `forming` (unclosed last candle, never stored); UI reads it optionally. */
export type KlineFormingBar = KlineBarValues & Readonly<{ observedAtMs: number }>
export type KlineQueryResult = BackendKlineQueryResult & Readonly<{ forming?: KlineFormingBar }>

export type KlineChartBar = KlineBarValues & Readonly<{ forming?: true }>

/** 图上要看的根数：约 1500 根，足够 1m 25 小时、5m 5 天、1d 6 年。 */
export const KLINE_VISIBLE_BARS = 1500

/** 可视根数按容器宽度算（每根约 8px），限制在 40–300 根；窗口太窄也不至于挤成一根线。 */
export function visibleBarsForWidth(width: number, fallback = 120): number {
  if (!Number.isFinite(width) || width <= 0) return fallback
  return Math.max(40, Math.min(300, Math.floor(width / 8)))
}

/** 默认跟随最新一根时，最新柱右侧留出的空白占可视宽度比例。 */
export const KLINE_RIGHT_GAP_RATIO = 0.2

/**
 * 跟随最新柱时的逻辑区间：可视宽度内约 80% 是 K 线、20% 是右侧留白。
 * 返回值与 lightweight-charts 的 Logical 位置对应（最后一张柱在 barCount - 1）。
 */
export function followVisibleRange(
  barCount: number,
  visibleBars: number,
  rightGapRatio: number = KLINE_RIGHT_GAP_RATIO
): Readonly<{ from: number; to: number; rightMarginBars: number }> {
  const bars = Math.max(1, Math.floor(visibleBars))
  const ratio = Math.max(0, Math.min(0.8, rightGapRatio))
  const rightMarginBars = Math.max(1, Math.round(bars * ratio / (1 - ratio)))
  return {
    from: Math.max(0, barCount - bars),
    to: barCount - 1 + rightMarginBars,
    rightMarginBars
  }
}

export type KlineLanguage = 'zh-CN' | 'en-US'

export function intervalMsOf(interval: KlineInterval): number {
  return MARKET_KLINE_INTERVAL_MS[interval]
}

export function retentionDaysOf(interval: KlineInterval): number | null {
  return MARKET_KLINE_RETENTION_DAYS[interval]
}

/** 查询窗口落在整周期边界上；后端只管已收盘，形成中的那根放在 `forming`。 */
export function klineQueryWindow(
  interval: KlineInterval,
  nowMs: number,
  bars: number = KLINE_VISIBLE_BARS
): Readonly<{ fromMs: number; toMs: number }> {
  const step = intervalMsOf(interval)
  const end = Math.floor(nowMs / step) * step
  return { fromMs: end - Math.max(1, Math.floor(bars)) * step, toMs: end }
}

/** 把未收盘的那根接在已收盘序列末尾；它不进本地表，也不参与已收盘/断档口径。 */
export function chartBarsOf(
  bars: readonly KlineBarValues[],
  forming: KlineFormingBar | undefined
): readonly KlineChartBar[] {
  const closed = [...bars].sort((left, right) => left.openMs - right.openMs)
  if (forming === undefined) return closed
  const before = closed.filter(bar => bar.openMs < forming.openMs)
  return [...before, { ...forming, forming: true as const }]
}

export function missingBarsTotal(gaps: readonly Readonly<{ missingBars: number }>[]): number {
  return gaps.reduce((total, gap) => total + gap.missingBars, 0)
}

export function hasGaps(result: KlineQueryResult): boolean {
  return missingBarsTotal(result.gaps) > 0
}

export function formatKlineTime(
  ms: number | undefined,
  timeZone: string,
  language: KlineLanguage
): string {
  if (ms === undefined || !Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
      timeZone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(ms))
  } catch {
    return ''
  }
}

export function formatKlinePrice(value: number, language: KlineLanguage): string {
  if (!Number.isFinite(value)) return ''
  try {
    return new Intl.NumberFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
      maximumFractionDigits: 2
    }).format(value)
  } catch {
    return String(value)
  }
}

/**
 * 画线工具（纯点位几何类，锚点数来自 lightweight-charts-drawing 的 OVERLAY_SPECS）。
 * 旧数据里的 `horizontal` 1 点别名继续可读，映射到 horizontal-line。
 * 需要文字/图片/表格/自由手绘等额外载荷的工具不在这一层（后端同样不收）。
 */
export const KLINE_DRAWING_POINT_COUNTS: Readonly<Record<string, number>> = USER_DRAWING_KINDS

/** 选择面板里的顺序：把最常用的放在前头，其余按几何族排列（不改变后端合法集合）。 */
export const KLINE_DRAWING_TOOL_ORDER = Object.freeze([
  'horizontal-line', 'horizontal-ray', 'vertical-line', 'cross-line',
  'trend-line', 'ray', 'extended-line', 'arrow', 'arrow-marker', 'arrow-mark-up', 'arrow-mark-down',
  'rectangle', 'circle', 'ellipse', 'triangle', 'rotated-rectangle', 'price-range', 'date-range',
  'date-and-price-range', 'fib-retracement', 'fib-channel', 'fib-time-zone', 'fib-circles', 'fib-spiral',
  'fib-speed-resistance-fan', 'fib-speed-resistance-arcs', 'fib-wedge', 'trend-based-fib-time',
  'trend-based-fib-extension', 'parallel-channel', 'disjoint-channel', 'flat-top-bottom', 'sector', 'curve',
  'arc', 'double-curve', 'pitchfork', 'schiff-pitchfork', 'modified-schiff-pitchfork', 'inside-pitchfork',
  'pitchfan', 'trend-angle', 'info-line', 'cyclic-lines', 'sine-line', 'time-cycles',
  'gann-fan', 'gann-box', 'gann-square', 'gann-square-fixed',
  'abcd-pattern', 'xabcd-pattern', 'cypher-pattern', 'triangle-pattern', 'head-and-shoulders',
  'three-drives-pattern', 'elliott-impulse', 'elliott-correction', 'elliott-triangle',
  'elliott-double-combo', 'elliott-triple-combo',
  'long-position', 'short-position', 'position-forecast',
  'anchored-vwap', 'regression-trend', 'anchored-volume-profile', 'fixed-range-volume-profile',
  'flag-mark', 'price-label'
] as const)

/** 画图弹窗的分组：70 种几何工具全部归入 8 组，不重不漏（用例钉住）。 */
export const KLINE_DRAWING_GROUPS = Object.freeze([
  {
    labelKey: 'drawingGroupLines',
    kinds: Object.freeze([
      'horizontal-line', 'horizontal-ray', 'vertical-line', 'cross-line', 'trend-line', 'ray',
      'extended-line', 'arrow', 'arrow-marker', 'arrow-mark-up', 'arrow-mark-down',
      'info-line', 'trend-angle', 'price-label', 'flag-mark'
    ])
  },
  {
    labelKey: 'drawingGroupShapes',
    kinds: Object.freeze(['rectangle', 'circle', 'ellipse', 'triangle', 'rotated-rectangle', 'sector'])
  },
  {
    labelKey: 'drawingGroupRanges',
    kinds: Object.freeze([
      'price-range', 'date-range', 'date-and-price-range',
      'long-position', 'short-position', 'position-forecast'
    ])
  },
  {
    labelKey: 'drawingGroupChannels',
    kinds: Object.freeze([
      'parallel-channel', 'disjoint-channel', 'flat-top-bottom', 'pitchfork', 'schiff-pitchfork',
      'modified-schiff-pitchfork', 'inside-pitchfork', 'pitchfan'
    ])
  },
  {
    labelKey: 'drawingGroupFib',
    kinds: Object.freeze([
      'fib-retracement', 'fib-channel', 'fib-time-zone', 'fib-circles', 'fib-spiral',
      'fib-speed-resistance-fan', 'fib-speed-resistance-arcs', 'fib-wedge',
      'trend-based-fib-time', 'trend-based-fib-extension'
    ])
  },
  {
    labelKey: 'drawingGroupGann',
    kinds: Object.freeze([
      'gann-fan', 'gann-box', 'gann-square', 'gann-square-fixed', 'cyclic-lines', 'sine-line', 'time-cycles'
    ])
  },
  {
    labelKey: 'drawingGroupPatterns',
    kinds: Object.freeze([
      'abcd-pattern', 'xabcd-pattern', 'cypher-pattern', 'triangle-pattern', 'head-and-shoulders',
      'three-drives-pattern', 'elliott-impulse', 'elliott-correction', 'elliott-triangle',
      'elliott-double-combo', 'elliott-triple-combo'
    ])
  },
  {
    labelKey: 'drawingGroupOther',
    kinds: Object.freeze([
      'curve', 'arc', 'double-curve', 'anchored-vwap', 'regression-trend',
      'anchored-volume-profile', 'fixed-range-volume-profile'
    ])
  }
] as const)

/** 指标弹窗的分类顺序（对应指标库的 8 个 category；值保持库里的英文分类原样）。 */
export const KLINE_INDICATOR_CATEGORY_ORDER = Object.freeze([
  'Moving Averages',
  'Trend',
  'Channels & Bands',
  'Volatility',
  'Momentum',
  'Oscillators',
  'Volume',
  'Candlestick Patterns'
] as const)

export type KlineDrawingKind = string

export type KlineDrawingAnchor = Readonly<{ timeMs: number; price: string }>

export type KlineUserDrawing = Readonly<{
  id: string
  origin: 'user'
  symbol: KlineSymbol
  kind: KlineDrawingKind
  anchors: readonly KlineDrawingAnchor[]
  createdAtMs: number
  updatedAtMs: number
}>

export function drawingKindLabel(kind: string, resolve: (key: string) => string): string {
  const canonical = kind === 'horizontal' ? 'horizontal-line' : kind
  const label = resolve(`tool.${canonical}`)
  return label === '' ? canonical : label
}

/** 画线插件的一根 Drawing（只取本页暴露的工具；别的工具若被塞进 JSON 不回存）。 */
export type KlinePluginDrawing = Readonly<{
  id: string
  kind: string
  points: readonly Readonly<{ time: unknown; price: unknown }>[]
}>

/** 本地 kind → 插件 kind（旧 horizontal 别名映射到 horizontal-line；新工具原样）。 */
export function pluginKindOf(kind: KlineDrawingKind): string | undefined {
  if (kind === 'horizontal') return 'horizontal-line'
  return kind in KLINE_DRAWING_POINT_COUNTS ? kind : undefined
}

export function userKindOf(pluginKind: string): KlineDrawingKind | undefined {
  return pluginKind in KLINE_DRAWING_POINT_COUNTS && pluginKind !== 'horizontal' ? pluginKind : undefined
}

export function pluginDrawingsOf(drawings: readonly KlineUserDrawing[]): KlinePluginDrawing[] {
  return drawings.map(drawing => ({
    id: drawing.id,
    kind: pluginKindOf(drawing.kind) ?? drawing.kind,
    points: drawing.anchors.map(anchor => ({
      time: Math.floor(anchor.timeMs / 1000),
      price: Number(anchor.price)
    }))
  }))
}

function numericPoint(point: Readonly<{ time: unknown; price: unknown }> | undefined): Readonly<{ timeMs: number; price: number }> | undefined {
  if (point === undefined) return undefined
  const time = typeof point.time === 'number' ? point.time : Number.NaN
  const price = typeof point.price === 'number' ? point.price : Number.NaN
  if (!Number.isFinite(time) || !Number.isFinite(price)) return undefined
  return { timeMs: time * 1000, price }
}

/** 插件里的 Drawing → 本地用户画线模型；anchor 用「根开盘时刻 + 价格」，与周期无关。 */
export function userDrawingsFromPlugin(
  drawings: readonly KlinePluginDrawing[],
  symbol: KlineSymbol,
  previous: ReadonlyMap<string, KlineUserDrawing>,
  nowMs: number
): KlineUserDrawing[] {
  const result: KlineUserDrawing[] = []
  for (const drawing of drawings) {
    const kind = userKindOf(drawing.kind)
    if (kind === undefined) continue
    const requiredPoints = KLINE_DRAWING_POINT_COUNTS[kind]
    if (requiredPoints === undefined) continue
    if (typeof drawing.id !== 'string' || drawing.id === '') continue
    const points = drawing.points.slice(0, requiredPoints).map(numericPoint)
    if (points.length !== requiredPoints || points.some(point => point === undefined)) continue
    const anchors = (points as Readonly<{ timeMs: number; price: number }>[]).map(point => ({
      timeMs: Math.round(point.timeMs),
      price: String(point.price)
    }))
    const old = previous.get(drawing.id)
    result.push({
      id: drawing.id,
      origin: 'user',
      symbol,
      kind,
      anchors,
      createdAtMs: old?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs
    })
  }
  return result
}

const sameDrawing = (left: KlineUserDrawing, right: KlineUserDrawing): boolean =>
  left.kind === right.kind && left.symbol === right.symbol &&
  left.anchors.length === right.anchors.length &&
  left.anchors.every((anchor, index) => anchor.timeMs === right.anchors[index]?.timeMs && anchor.price === right.anchors[index]?.price)

/** 前后两版用户画线的差异：新增/改动的存，消失的删。 */
export function diffUserDrawings(
  previous: readonly KlineUserDrawing[],
  next: readonly KlineUserDrawing[]
): Readonly<{ saves: KlineUserDrawing[]; deletes: string[] }> {
  const previousById = new Map(previous.map(drawing => [drawing.id, drawing]))
  const nextIds = new Set(next.map(drawing => drawing.id))
  return {
    saves: next.filter(drawing => {
      const old = previousById.get(drawing.id)
      return old === undefined || !sameDrawing(old, drawing)
    }),
    deletes: previous.filter(drawing => !nextIds.has(drawing.id)).map(drawing => drawing.id)
  }
}

export function klineStatusOf(result: KlineQueryResult): 'available' | 'empty' | 'unavailable' | 'gap' | 'disabled' {
  if (result.state !== 'available') return result.state
  if (result.caveats.includes('source-disabled')) return 'disabled'
  return hasGaps(result) ? 'gap' : 'available'
}

/** 页面对读口的输入由 UI 决定：这里只暴露纯函数，便于用例钉住窗口与转换。 */
export function klineQueryInput(symbol: KlineSymbol, interval: KlineInterval, nowMs: number, bars = KLINE_VISIBLE_BARS): KlineQueryInput {
  return { symbol, interval, ...klineQueryWindow(interval, nowMs, bars) }
}

export type KlineIndicatorId = 'MA' | 'EMA' | 'BOLL' | 'MACD' | 'RSI' | 'KDJ' | 'ATR' | 'MAVOL'
export type KlineIndicatorState = Readonly<Record<KlineIndicatorId, boolean>>

export const KLINE_INDICATORS = Object.freeze([
  { id: 'MA', pane: 'main', labelKey: 'indicatorMa', defaultOn: true },
  { id: 'EMA', pane: 'main', labelKey: 'indicatorEma', defaultOn: false },
  { id: 'BOLL', pane: 'main', labelKey: 'indicatorBoll', defaultOn: false },
  { id: 'MACD', pane: 'sub', labelKey: 'indicatorMacd', defaultOn: true },
  { id: 'RSI', pane: 'sub', labelKey: 'indicatorRsi', defaultOn: false },
  { id: 'KDJ', pane: 'sub', labelKey: 'indicatorKdj', defaultOn: false },
  { id: 'ATR', pane: 'sub', labelKey: 'indicatorAtr', defaultOn: false },
  { id: 'MAVOL', pane: 'volume', labelKey: 'indicatorMavol', defaultOn: true }
] as const)

export const KLINE_DEFAULT_INDICATORS: KlineIndicatorState = Object.freeze({
  MA: true, EMA: false, BOLL: false, MACD: false, RSI: false, KDJ: false, ATR: false, MAVOL: true
})
