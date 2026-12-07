import {
  coversRatioWindow,
  hasAcceptableGaps,
  isLongShortRatioSeries,
  longShortRatioPolicy,
  longShortRatioUnavailable,
  type LongShortRatioPoint,
  type LongShortRatioResult,
  type LongShortRatioSeriesId
} from '../../../contracts/longShortRatio'

/**
 * 三条多空比端点 → 多空比契约。
 *
 * 源的实际形状（2026-12-07 实测，Binance BTCUSDT、`interval=1h`）：
 * `{ code, msg, data: [ { time: <ms>, open, high, low, close }, … ] }`，
 * **值是字符串**（`"2.4864"`），一次给 500 条。图上画的是比值本身，所以取 `close`。
 *
 * 两件事只在这里做一次：
 * - **按窗口裁，不按条数裁**：`startTime` 在源上不生效（实测固定回 500 条），所以窗口只能自己裁；
 * - **缺口留着**：源少一小时就少一个点，不插值、不补点——「缺」和「0」不是一件事。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 一条序列 → 契约里的点；形状坏掉返回 undefined（宁可整条读不到，也不给一列假数）。 */
export function parseLongShortSeries(payload: unknown): readonly LongShortRatioPoint[] | undefined {
  if (!isRecord(payload)) return undefined
  const data = payload.data
  if (!Array.isArray(data)) return undefined
  const points: LongShortRatioPoint[] = []
  for (const row of data) {
    if (!isRecord(row)) return undefined
    const { time, close } = row
    if (typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0) return undefined
    const ratio = typeof close === 'string' ? Number(close) : close
    if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return undefined
    points.push(Object.freeze({ observedAt: new Date(time).toISOString(), ratio }))
  }
  return Object.freeze(points)
}

/** 裁到窗口内：只留 `asOf - windowMs` 之后的点，并把末点限制在 `asOf` 以内。 */
export function clipToWindow(
  points: readonly LongShortRatioPoint[],
  asOf: string,
  windowMs: number = longShortRatioPolicy.windowMs
): readonly LongShortRatioPoint[] {
  const end = Date.parse(asOf)
  if (!Number.isFinite(end)) return Object.freeze([])
  const start = end - windowMs
  const kept = points.filter((point) => {
    const at = Date.parse(point.observedAt)
    return Number.isFinite(at) && at > start && at <= end
  })
  // 源若给多了，保留最近的一段：上限按点数，超出就从最旧丢。
  return Object.freeze(kept.slice(-longShortRatioPolicy.maximumPoints))
}

export type LongShortRatioPayloads = Readonly<Record<LongShortRatioSeriesId, unknown>>

/**
 * 三条一起合成 DTO。
 *
 * 三态：任一条读不到 → `unavailable`（不能拿另两条顶）；三条都确实没有点 → `empty`；
 * 否则 `available`。覆盖判据按首末跨度（缺口允许），理由写在契约里。
 */
export function parseLongShortRatio(input: Readonly<{
  payloads: LongShortRatioPayloads
  asset: 'btc' | 'eth'
  asOf: string
}>): LongShortRatioResult {
  const trimmed: Partial<Record<LongShortRatioSeriesId, readonly LongShortRatioPoint[]>> = {}
  for (const series of longShortRatioPolicy.series) {
    const parsed = parseLongShortSeries(input.payloads[series])
    if (parsed === undefined) return longShortRatioUnavailable()
    const clipped = clipToWindow(parsed, input.asOf)
    if (clipped.length > 0 && !isLongShortRatioSeries(clipped)) return longShortRatioUnavailable()
    trimmed[series] = clipped
  }
  if (longShortRatioPolicy.series.every(series => (trimmed[series] ?? []).length === 0)) {
    return Object.freeze({ state: 'empty' as const, asOf: input.asOf })
  }
  for (const series of longShortRatioPolicy.series) {
    const points = trimmed[series]!
    if (points.length === 0) return longShortRatioUnavailable()
    // 覆盖不满（首点太晚 / 末点太旧）也算读不到：图上写「近 7 天」就得真有 7 天。
    const covered = coversRatioWindow({
      firstObservedAt: points[0]!.observedAt,
      lastObservedAt: points[points.length - 1]!.observedAt,
      asOf: input.asOf,
      barMs: longShortRatioPolicy.barMs,
      windowMs: longShortRatioPolicy.windowMs
    })
    if (!covered) return longShortRatioUnavailable()
    // 连续缺口封顶：跨度够但中间断了一个多整天，「近 7 天」这条线就是首末两点连出来的假线。
    if (!hasAcceptableGaps(points)) return longShortRatioUnavailable()
  }
  return Object.freeze({
    state: 'available' as const,
    asOf: input.asOf,
    asset: input.asset,
    barMs: longShortRatioPolicy.barMs,
    windowMs: longShortRatioPolicy.windowMs,
    points: Object.freeze({
      topPositions: trimmed.topPositions!,
      topAccounts: trimmed.topAccounts!,
      allAccounts: trimmed.allAccounts!
    })
  })
}
