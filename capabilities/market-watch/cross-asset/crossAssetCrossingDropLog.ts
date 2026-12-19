/**
 * 相对强弱「换人」被丢弃时的日志：**同一条只记一次**。
 *
 * 2026-12-14 22:55 的日志：`MI_RELATIVE_STRENGTH_CROSSING_DROPPED` 每两分钟 285 条，可内容只有三条
 * （btc-dxy、eth-dxy 差值擦边，index-dxy 等不满确认），`at` 也一直是同一个时刻——每轮快照查询都从头
 * 判一遍、每次都把同样的三条重新写一行。读者看不见这些行，代价却落在主线程上：JSON 序列化 + 落盘，
 * 每秒三条，日志轮转也被它们挤掉真正有用的记录。
 *
 * 判据只按内容去重（`a + b + 时刻 + 原因`）：同一对腿、同一格、同一原因只记一次；某一格换成新的时刻
 * 就是新事实，照记。`reverted`（翻回来）本来就不记，这里保持。
 *
 * 上限 512 条：这一份是**诊断日志的去重窗**，不是证据归档；窗口满了丢最旧的一条，不许无限长。
 */
export type DroppedCrossing = Readonly<{ a: string; b: string; at: string; reason: string }>

export type CrossingDropLog = (marker: string, detail: Readonly<Record<string, string>>) => void

export const CROSSING_DROP_MARKER = 'MI_RELATIVE_STRENGTH_CROSSING_DROPPED'
export const CROSSING_DROP_MEMORY = 512

const logged = new Set<string>()

/** 用例用：别让上一个用例记过的键串到下一个。 */
export function resetCrossingDropLogForTests(): void {
  logged.clear()
}

export function logCrossingDropOnce(log: CrossingDropLog | undefined, dropped: DroppedCrossing): void {
  if (log === undefined) return
  // 翻回来是正常噪声，不记（与改动前的口径一致）。
  if (dropped.reason === 'reverted') return
  const key = `${dropped.a}|${dropped.b}|${dropped.at}|${dropped.reason}`
  if (logged.has(key)) return
  if (logged.size >= CROSSING_DROP_MEMORY) {
    const oldest = logged.values().next()
    if (!oldest.done) logged.delete(oldest.value)
  }
  logged.add(key)
  log(CROSSING_DROP_MARKER, { a: dropped.a, b: dropped.b, at: dropped.at, reason: dropped.reason })
}
