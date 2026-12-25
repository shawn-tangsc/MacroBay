import {
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_RETENTION_DAYS,
  type KlineQueryInput,
  type KlineQueryResult,
  type MarketKlineInterval,
  type MarketKlineSymbol,
  type UserDrawing,
  type UserDrawingKind
} from '../../kline/klineContracts'

export type KlineSymbol = MarketKlineSymbol
export type KlineInterval = MarketKlineInterval
export type KlineUserDrawing = UserDrawing
export type KlineDrawingKind = UserDrawingKind
export type { KlineQueryInput, KlineQueryResult }

/** 图上要看的根数：约 1500 根，足够 1m 25 小时、5m 5 天、1d 6 年。 */
export const KLINE_VISIBLE_BARS = 1500

export type KlineLanguage = 'zh-CN' | 'en-US'

export function intervalMsOf(interval: KlineInterval): number {
  return MARKET_KLINE_INTERVAL_MS[interval]
}

export function retentionDaysOf(interval: KlineInterval): number | null {
  return MARKET_KLINE_RETENTION_DAYS[interval]
}

/** 查询窗口落在整周期边界上；后端只管已收盘，未收盘那根由它自己筛掉。 */
export function klineQueryWindow(
  interval: KlineInterval,
  nowMs: number,
  bars: number = KLINE_VISIBLE_BARS
): Readonly<{ fromMs: number; toMs: number }> {
  const step = intervalMsOf(interval)
  const end = Math.floor(nowMs / step) * step
  return { fromMs: end - Math.max(1, Math.floor(bars)) * step, toMs: end }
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

/** 画线插件的一根 Drawing（只取本页暴露的两档；别的工具若被塞进 JSON 不回存）。 */
export type KlinePluginDrawing = Readonly<{
  id: string
  kind: string
  points: readonly Readonly<{ time: unknown; price: unknown }>[]
}>

const PLUGIN_KIND_OF: Readonly<Record<UserDrawingKind, string>> = {
  horizontal: 'horizontal-line',
  'trend-line': 'trend-line'
}

const USER_KIND_OF: Readonly<Record<string, UserDrawingKind>> = {
  'horizontal-line': 'horizontal',
  'trend-line': 'trend-line'
}

export function pluginKindOf(kind: UserDrawingKind): 'horizontal-line' | 'trend-line' {
  return PLUGIN_KIND_OF[kind] as 'horizontal-line' | 'trend-line'
}

export function userKindOf(pluginKind: string): UserDrawingKind | undefined {
  return USER_KIND_OF[pluginKind]
}

export function pluginDrawingsOf(drawings: readonly KlineUserDrawing[]): KlinePluginDrawing[] {
  return drawings.map(drawing => ({
    id: drawing.id,
    kind: pluginKindOf(drawing.kind),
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
    if (typeof drawing.id !== 'string' || drawing.id === '') continue
    const requiredPoints = kind === 'horizontal' ? 1 : 2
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
