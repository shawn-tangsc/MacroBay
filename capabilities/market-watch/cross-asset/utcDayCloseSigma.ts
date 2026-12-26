import type {
  PriceBasisReadFailureReason,
  UtcDayCloseSigmaReading
} from '../contracts/priceBasisSeriesContracts'
import { PRICE_BASIS_SIGMA_POLICY } from '../contracts/priceBasisSeriesContracts'

const DAY_MS = 86_400_000

/** 参与 σ 的一根 UTC 日收盘（`UtcDayClose` 的结构子集，便于纯函数用例直接喂）。 */
export type SigmaDayClose = Readonly<{
  day: string
  value: number
  resolution: '5m' | '1h'
}>

export type UtcDayCloseSigmaWindow = Readonly<{
  fromDay: string
  toDay: string
  days: readonly string[]
  /** 21 天窗口第一天 00:00Z 的毫秒。 */
  fromDayStartMs: number
  /** 窗口最后一天（昨天）收盘所在的时刻，即今天 00:00Z。 */
  toDayEndMs: number
}>

/**
 * σ 的 21 个 UTC 自然日窗口：截至 `asOf` 所在的 UTC 日之前一天（只取已收完的自然日），
 * 往前数 21 天（含首尾）。窗口固定 21 根收盘 → 20 个日收益；缺日就是缺日，不补。
 */
export function utcDayCloseSigmaWindow(asOfMs: number): UtcDayCloseSigmaWindow {
  const todayStartMs = Math.floor(asOfMs / DAY_MS) * DAY_MS
  const toDayEndMs = todayStartMs
  const fromDayStartMs = toDayEndMs - PRICE_BASIS_SIGMA_POLICY.days * DAY_MS
  const days = Array.from({ length: PRICE_BASIS_SIGMA_POLICY.days }, (_, index) =>
    new Date(fromDayStartMs + index * DAY_MS).toISOString().slice(0, 10))
  return Object.freeze({
    fromDay: days[0]!,
    toDay: days.at(-1)!,
    days: Object.freeze(days),
    fromDayStartMs,
    toDayEndMs
  })
}

/**
 * σ（唯一实现点，market-watch）：`closeAtUtcDay` 的 21 个 UTC 日收盘 → 20 个简单日收益
 * （`r_i = close_i / close_{i-1} − 1`）→ 样本标准差（n−1，分母 19）。
 *
 * 任何一天缺收盘（或收盘不是有限正数）→ `value: null` + `missingReason: 'insufficient-utc-day-closes'`，
 * 不写 0、不拿最近的收盘顶替；`sampleCount` 如实写算得出的连续日收益对数量（0..19）。
 * 粒度按这一版实际用到的收盘标：全 5m → `5m`、全 1h → `1h`、混用 → `mixed`。
 *
 * **单位 = 百分点（%）**，与酉鸡 `returnPercent` / G3 的 `r` 同口径，`0.5σ` 直接可比（不另乘 100）。
 */
export function computeUtcDayCloseSigma(input: Readonly<{
  asOfMs: number
  closes: ReadonlyMap<string, SigmaDayClose>
}>): UtcDayCloseSigmaReading {
  const window = utcDayCloseSigmaWindow(input.asOfMs)
  const usable = window.days.map(day => {
    const close = input.closes.get(day)
    if (close === undefined) return undefined
    if (!Number.isFinite(close.value) || close.value <= 0) return undefined
    return close.resolution === '5m' || close.resolution === '1h' ? close : undefined
  })
  const returns: number[] = []
  for (let index = 1; index < usable.length; index += 1) {
    const previous = usable[index - 1]
    const current = usable[index]
    if (previous === undefined || current === undefined) continue
    returns.push(current.value / previous.value - 1)
  }
  if (usable.some(close => close === undefined)) {
    return missingSigma(window, returns.length, 'insufficient-utc-day-closes')
  }
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)
  const resolutions = new Set(usable.map(close => close!.resolution))
  return Object.freeze({
    value: Math.sqrt(variance) * 100,
    sampleCount: returns.length,
    method: PRICE_BASIS_SIGMA_POLICY.method,
    fromDay: window.fromDay,
    toDay: window.toDay,
    resolution: resolutions.size === 1 ? [...resolutions][0]! : 'mixed'
  })
}

/** 读历史失败时也给出与成功同形的缺失读数（窗口边界照写，原因具名，不写 0）。 */
export function missingUtcDayCloseSigma(
  asOfMs: number,
  reason: PriceBasisReadFailureReason,
  sampleCount = 0
): UtcDayCloseSigmaReading {
  return missingSigma(utcDayCloseSigmaWindow(asOfMs), sampleCount, reason)
}

function missingSigma(
  window: UtcDayCloseSigmaWindow,
  sampleCount: number,
  reason: PriceBasisReadFailureReason
): UtcDayCloseSigmaReading {
  return Object.freeze({
    value: null,
    sampleCount,
    method: PRICE_BASIS_SIGMA_POLICY.method,
    fromDay: window.fromDay,
    toDay: window.toDay,
    resolution: null,
    missingReason: reason
  })
}
