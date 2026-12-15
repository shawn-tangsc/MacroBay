/**
 * 资金面的两条**领先读数**（用户 2026-12-13 批准）：信用利差（HY/IG OAS）与美元融资（日元、逆回购）。
 *
 * 这个文件只管一件事：**把一天一条的 FRED 读数判成「有」还是「缺」**。
 *
 * 三条口径写死在这里，任何调用方都不许绕：
 * 1. **日频收盘，大约滞后一个交易日**：读数必须带它**自己的观测日**，没有观测日就不算读到——
 *    拿抓取时刻顶观测日，会把「昨天收盘的利差」说成「现在」。
 * 2. **缺就是缺**：读不到返回 `missing`，**不返回 0、不返回上一交易日的值**。0 是一个真实读数
 *    （利差贴到 0 也是 0），「缺」与「0」混在一起，读者会把没拿到看成钱极松。
 * 3. **不补历史**：函数只接受「这一次的读数」，根本没有「上一值」这个入参——想拿旧值顶的人
 *    在这个签名上就做不到。
 *
 * ICE 的数据有再分发限制：这里只落「我们自己算出的读数」（比如走阔多少基点），
 * 不缓存、不导出、不转发源端原始序列。展示也只在本机。
 */

export type FundsLeadReadingId = 'credit-spread-hy' | 'credit-spread-ig' | 'usd-jpy' | 'reverse-repo' | 'tga'

/** 一条日频读数：值 + 它自己的观测日（`YYYY-MM-DD`，源端收盘那天）。 */
export type FundsDailyReading = Readonly<{ value: number | null; observedAt: string | null }>

export type FundsLeadReading =
  | Readonly<{ id: FundsLeadReadingId; state: 'available'; value: number; observedAt: string }>
  /** `not-read`＝这次没拿到；`no-observation`＝给了值但没有观测日，按缺处理。 */
  | Readonly<{ id: FundsLeadReadingId; state: 'missing'; reason: 'not-read' | 'no-observation' }>

const dayPattern = /^\d{4}-\d{2}-\d{2}$/

/**
 * 判一条读数。**没有 0 兜底、没有上值兜底**：
 * - 值不是有限数（null / NaN / Infinity）→ `not-read`；
 * - 值有、但没有合法观测日（或观测日在未来）→ `no-observation`，同样按「缺」；
 * - 值恰好是 0 → **是可用读数**，照常返回 `available`。
 */
export function fundsLeadReadingOf(
  id: FundsLeadReadingId,
  reading: FundsDailyReading | undefined,
  todayUtc: string
): FundsLeadReading {
  if (reading === undefined || typeof reading.value !== 'number' || !Number.isFinite(reading.value)) {
    return Object.freeze({ id, state: 'missing' as const, reason: 'not-read' as const })
  }
  const day = reading.observedAt
  if (typeof day !== 'string' || !dayPattern.test(day) || day > todayUtc) {
    return Object.freeze({ id, state: 'missing' as const, reason: 'no-observation' as const })
  }
  return Object.freeze({ id, state: 'available' as const, value: reading.value, observedAt: day })
}

/**
 * 一批读数一起判：**只返回拿到的那几条**，缺的由调用方按「这一行不画」处理。
 * 为什么不返回带 `missing` 的占位：界面上「缺」不许写成 0 或空占位，最省事的做法就是不给它行。
 */
export function availableLeadReadings(
  readings: readonly Readonly<{ id: FundsLeadReadingId; reading?: FundsDailyReading }>[],
  todayUtc: string
): readonly Extract<FundsLeadReading, { state: 'available' }>[] {
  return Object.freeze(readings.flatMap((entry) => {
    const judged = fundsLeadReadingOf(entry.id, entry.reading, todayUtc)
    return judged.state === 'available' ? [judged] : []
  }))
}
