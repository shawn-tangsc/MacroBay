/**
 * DVOL 的**只读**读取口（Chief 2026-12-13）。形态照 VIX 那条（`vixReading.ts`）：
 * 四态、0 不当空、读不到与没有分开，一条读数一个指数（BTC / ETH 各一条，不合并）。
 *
 * DVOL 是 Deribit 的加密波动率指数（`btcdvol_usdc` / `ethdvol_usdc`），与 VIX 不是一把尺子：
 * 这里只给读数与它的采集时刻，**不给方向**，也不判断高低。
 */

export type DvolIndex = 'BTC' | 'ETH'

/** 库侧的一行：采集时刻（ISO）与读数。 */
export type DvolStoredPoint = Readonly<{ observedAt: string; value: number }>

export type DvolReadResult =
  | Readonly<{ state: 'available'; index: DvolIndex; value: number; observedAt: string; unit: 'index' }>
  /** 这个指数还没有落过任何一行。 */
  | Readonly<{ state: 'empty' }>
  /** 读库失败，或那一行不是可用读数。 */
  | Readonly<{ state: 'unavailable'; failureCode: 'read-failed' | 'reading-invalid' }>

/**
 * 读一条 DVOL。**只读**：调用方注入 `readLatest`（存储的 `readLatest(index)`），
 * 本函数不认源、不补值，也不把实时值当收盘。
 */
export function readDvol(input: Readonly<{
  index: DvolIndex
  readLatest: (index: DvolIndex) => DvolStoredPoint | undefined
}>): DvolReadResult {
  let point: DvolStoredPoint | undefined
  try {
    point = input.readLatest(input.index)
  } catch {
    return Object.freeze({ state: 'unavailable', failureCode: 'read-failed' })
  }
  if (point === undefined) return Object.freeze({ state: 'empty' })
  if (typeof point.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(point.observedAt)) {
    return Object.freeze({ state: 'unavailable', failureCode: 'reading-invalid' })
  }
  if (!Number.isFinite(point.value) || point.value <= 0) {
    return Object.freeze({ state: 'unavailable', failureCode: 'reading-invalid' })
  }
  return Object.freeze({
    state: 'available', index: input.index, value: point.value, observedAt: point.observedAt, unit: 'index'
  })
}
