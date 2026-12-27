/**
 * 酉鸡行情带「24h 变化」的两条口径（加密总市值 % / BTC 市占率 pp）：
 * 只认真实覆盖 ≥24 小时的冻结序列——最新点 vs 24 小时前最近点；覆盖不足按不可算返回 null（页面写 —），
 * 不拿更短窗口首尾差充 24h、不编。
 */
export type TapePoint = Readonly<{ at: string; value: number }>
export type TapeBaseline = Readonly<{ at: string; value: number }>

const DAY_MS = 24 * 60 * 60 * 1000

function base24hAgoOf(points: readonly TapePoint[], baseline?: TapeBaseline): TapePoint | null {
  if (points.length < 2) return null
  const last = points[points.length - 1]!
  const lastMs = Date.parse(last.at)
  if (!Number.isFinite(lastMs)) return null
  if (baseline !== undefined) {
    const baselineMs = Date.parse(baseline.at)
    if (Number.isFinite(baselineMs) && lastMs - baselineMs >= DAY_MS) return baseline
  }
  const first = points[0]!
  const firstMs = Date.parse(first.at)
  if (!Number.isFinite(firstMs)) return null
  if (lastMs - firstMs < DAY_MS) return null
  const cutoff = lastMs - DAY_MS
  let base = first
  for (const point of points) {
    const ms = Date.parse(point.at)
    if (Number.isFinite(ms) && ms <= cutoff) base = point
  }
  return base
}

/** 24h 百分比变化（加密总市值）：最新点 vs 24 小时前最近点；覆盖不足或基点为 0 → null。 */
export function percentChange24hOverDay(points: readonly TapePoint[], baseline?: TapeBaseline): number | null {
  const base = base24hAgoOf(points, baseline)
  if (base === null || base.value === 0) return null
  const last = points[points.length - 1]!
  return (last.value / base.value - 1) * 100
}

/** 24h 百分点差（BTC 市占率，单位 pp）：最新点 − 24 小时前最近点；覆盖不足 → null。 */
export function difference24hOverDay(points: readonly TapePoint[], baseline?: TapeBaseline): number | null {
  const base = base24hAgoOf(points, baseline)
  if (base === null) return null
  const last = points[points.length - 1]!
  return last.value - base.value
}
