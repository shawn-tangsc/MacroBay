import { barRetentionPolicy } from '@capabilities/data-sources'
import { crossAssetPolicy } from './crossAssetPolicy'

/**
 * 「某一天（UTC 日）的收盘」——日界与折叠规则**只在这里实现一次**（用户 2026-12-13 要求）。
 *
 * 为什么需要它：情绪卡底要跟 VIX 对齐「11-13 收盘 vs 12-10 收盘」。跨资产图只给 24h/7d 的收益，
 * 没有「某一天的收盘」这个读口；而直接 `queryAt` 只能读 7 天（`historyMaxPoints × 5m`，超了抛
 * `invalid-query`），30 天窗口必须切片。再让第二个消费者自己算日界，就会长出第二套口径。
 *
 * 三条口径（都在这里钉死）：
 * 1. **日界 = UTC 00:00Z**：取 `barEndMs <= 次日 00:00Z` 里**最后一根**的收盘。5 分钟粒度下它就是
 *    23:55 那根（收于 00:00Z），不是「最近一个 5m 点」；
 * 2. **8 天以外只有小时线**（`barRetentionPolicy.hotMs`）：折叠保留的是**整点开盘**那根（23:00），
 *    所以那天的收盘实际落在 23:00–23:05，`observedAt` 照实写，`resolution` 标 `1h`——
 *    不假装它是 23:55 的收盘；
 * 3. **读不到就是读不到**：该日没有入库的收盘，返回 `undefined`，由调用方按 empty / unavailable 表达，
 *    不许拿最近一根顶替、更不许写 0。
 */
export type UtcDayClose = Readonly<{
  /** 收盘价（USD）。 */
  value: number
  /** 这一根 K 的收线时刻（UTC，规范 ISO）：5m 时是 00:00Z，小时线时是 23:05Z 这种。 */
  observedAt: string
  /** 这一根的开盘时刻（UTC）。 */
  barOpenAt: string
  /** 哪一天（`YYYY-MM-DD`，UTC 日界）。 */
  day: string
  /** 这一天的粒度：热层内是 5 分钟，8 天以外只有小时线。 */
  resolution: '5m' | '1h'
}>

type Bar = Readonly<{ barOpenMs: number; barEndMs: number; close: string }>

export type CrossAssetStoredSymbol = 'BTCUSDT' | 'ETHUSDT' | 'QQQUSDT' | 'USTEC'

export type UtcDayCloseDeps = Readonly<{
  /** 只需要 `queryAt`；跨资产 store 直接满足。 */
  queryAt: (input: Readonly<{ symbol: CrossAssetStoredSymbol; fromMs: number; toMs: number; asOfMs: number }>) => readonly Bar[]
}>

const DAY_MS = 86_400_000

/** `YYYY-MM-DD`（UTC 日界）→ 该日 00:00Z 的毫秒；格式不对返回 `undefined`。 */
export function utcDayStartMs(day: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return undefined
  const ms = Date.parse(`${day}T00:00:00.000Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day) ? ms : undefined
}

/**
 * 取某一天（UTC）的收盘。
 *
 * @param deps     跨资产 store（只用 `queryAt`）
 * @param symbol   要取的品种（BTCUSDT / ETHUSDT / QQQUSDT / USTEC）
 * @param day      `YYYY-MM-DD`（UTC 日）
 * @param asOfMs   读取的截止时刻（用它判热层/冷层，也做查询上界）
 */
export function closeAtUtcDay(
  deps: UtcDayCloseDeps,
  input: Readonly<{ symbol: CrossAssetStoredSymbol; day: string; asOfMs: number }>
): UtcDayClose | undefined {
  const dayStart = utcDayStartMs(input.day)
  if (dayStart === undefined) return undefined
  const dayEnd = dayStart + DAY_MS
  // 单日窗口远小于一次读取上限（2017 根 × 5m），这里不需要切片；上界让 toMs 不超过 asOf。
  const toMs = Math.min(dayEnd, input.asOfMs)
  if (toMs <= dayStart) return undefined
  const bars = deps.queryAt({ symbol: input.symbol, fromMs: dayStart, toMs, asOfMs: input.asOfMs })
  // 只认「收线时刻不晚于次日零点」的最后一根：跨过日界的未完成桶不算这一天的收盘。
  const candidates = bars.filter(bar => bar.barEndMs <= dayEnd).sort((a, b) => a.barEndMs - b.barEndMs)
  const last = candidates.at(-1)
  if (last === undefined) return undefined
  const value = Number(last.close)
  if (!Number.isFinite(value) || value <= 0) return undefined
  // 热层（8 天）内是 5 分钟线；之外被折叠成整点那根，粒度如实标 1h。
  const resolution: '5m' | '1h' = dayEnd >= input.asOfMs - barRetentionPolicy.hotMs ? '5m' : '1h'
  return Object.freeze({
    value,
    observedAt: new Date(last.barEndMs).toISOString(),
    barOpenAt: new Date(last.barOpenMs).toISOString(),
    day: input.day,
    resolution
  })
}

/**
 * 首尾两天一次取齐（情绪卡底的用法）：任何一端读不到就**不给这一端**，由调用方分别表达
 * empty / unavailable；不拿另一端顶替，也不返回一个「差值」。
 */
export function closesBetweenUtcDays(
  deps: UtcDayCloseDeps,
  input: Readonly<{ symbol: CrossAssetStoredSymbol; fromDay: string; toDay: string; asOfMs: number }>
): Readonly<{ from?: UtcDayClose; to?: UtcDayClose }> {
  const from = closeAtUtcDay(deps, { symbol: input.symbol, day: input.fromDay, asOfMs: input.asOfMs })
  const to = closeAtUtcDay(deps, { symbol: input.symbol, day: input.toDay, asOfMs: input.asOfMs })
  return Object.freeze({ ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) })
}

/** 读取跨度上限（给调用方判断是否需要切片用）：`historyMaxPoints × 5m`。 */
export const UTC_DAY_CLOSE_MAX_SPAN_MS = crossAssetPolicy.historyMaxPoints * crossAssetPolicy.intervalMs
