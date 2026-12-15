/**
 * VIX 的**只读**读取口（Chief 2026-12-13：波动率是 risk-on/off 的三条领先腿之一）。
 *
 * 归资金情绪这条线接读取：VIX 的数据由宏观线在 FRED 上采（`VIXCLS → series 'vix'`），
 * 这里只做「把库里那一行读成一条读数」，不采集、不重算、不改 FRED 配置。
 *
 * 三条口径写在这里，别处不再各写一份：
 * - **VIX 只作风险偏好读数，不给方向**：读数本身是一个水平，不产出「上行 / 下行」这种判断；
 *   方向由分析层按快照来写。
 * - **「没有」与「读不到」是两态**：库读炸了是 `unavailable`，序列还没落过一行是 `empty`；
 *   两者都不许回 0——0 是真实的低波动读数。
 * - **观测日取 `at_ms`**：日频序列的 `at_ms` 是那一天的 00:00（源自己的日标签），不是本机时刻。
 */

/** 读者拿到的一条 VIX 读数。`observedAt` 是 UTC 日期时刻（ISO），单位是点数。 */
export type VixReading =
  | Readonly<{ state: 'available'; value: number; observedAt: string; unit: 'index' }>
  /** 序列存在、但还没有任何一行（刚接上源）。不是 0，也不是「波动率低」。 */
  | Readonly<{ state: 'empty' }>
  /** 读库失败或那一行不是一条可用读数。 */
  | Readonly<{ state: 'unavailable'; failureCode: 'read-failed' | 'reading-invalid' }>

/** 库侧的一行：宏观点表按 `at_ms` 升序存日值。 */
export type VixStoredPoint = Readonly<{ atMs: number; value: number }>

/**
 * 读一条 VIX。**只读**：调用方注入 `readLatest`（宏观市场存储的 `latest('vix')`），
 * 本函数不认库、不认源，也永远不会自己补一个值。
 */
export function readVix(input: Readonly<{
  readLatest: () => VixStoredPoint | undefined
}>): VixReading {
  let point: VixStoredPoint | undefined
  try {
    point = input.readLatest()
  } catch {
    return Object.freeze({ state: 'unavailable', failureCode: 'read-failed' })
  }
  if (point === undefined) return Object.freeze({ state: 'empty' })
  const { atMs, value } = point
  // 一天一个点：`atMs` 必须是能落成 UTC 日的整数毫秒；不是就不是一条日读数。
  if (!Number.isFinite(atMs) || !Number.isSafeInteger(atMs) || atMs <= 0) {
    return Object.freeze({ state: 'unavailable', failureCode: 'reading-invalid' })
  }
  if (!Number.isFinite(value)) return Object.freeze({ state: 'unavailable', failureCode: 'reading-invalid' })
  return Object.freeze({
    state: 'available',
    value,
    observedAt: new Date(atMs).toISOString(),
    unit: 'index'
  })
}
