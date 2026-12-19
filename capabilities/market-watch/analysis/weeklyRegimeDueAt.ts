/**
 * 周档的到期时刻（需求稿 185 / 技术方案 186 §2）：**下一个周一 08:00（读者时区）**，生成时定格成 UTC。
 *
 * 三条边界：
 * 1. **一处实现**：到期怎么算只在这个纯函数里，别在写侧与核验侧各算一遍；
 * 2. **生成时定格**：返回 UTC 字符串写进 `verification_due_at`，之后读者改时区也不回头改它——
 *    「这一条判断什么时候到期」是写下那一刻的事实，不是随设置漂移的现值；
 * 3. **严格晚于当前**：档在周一 08:00 跑，所以下一次到期就是下一个周一；不会把「此刻」算成到期。
 */
/** 某个 UTC 瞬时在指定时区的墙钟分量。 */
function zonedParts(utcMs: number, timeZone: string): Readonly<{ year: number; month: number; day: number }> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(utcMs))
  const value = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value)
  return { year: value('year'), month: value('month'), day: value('day') }
}

/** 该时区在某个瞬时相对 UTC 的偏移（毫秒）。用「同一瞬时的墙钟 − UTC」算，不手抄时区表。 */
function offsetMsAt(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(utcMs))
  const value = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value)
  const asIfUtc = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour') % 24, value('minute'), value('second'))
  return asIfUtc - utcMs
}

/** 把「某时区的墙上时刻」换算成 UTC 毫秒：先用一次偏移试算，再用落点偏移校正（跨夏令时那次换季）。 */
function utcOfZonedWallClock(year: number, month: number, day: number, hour: number, timeZone: string): number {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, 0, 0)
  const firstOffset = offsetMsAt(wallAsUtc, timeZone)
  let candidate = wallAsUtc - firstOffset
  const secondOffset = offsetMsAt(candidate, timeZone)
  if (secondOffset !== firstOffset) candidate = wallAsUtc - secondOffset
  return candidate
}

/**
 * @param asOfIso 这次周档运行的时刻（生成时定格的那一个）
 * @param timeZone 读者设置时区
 * @returns 下一个周一 08:00（该时区）对应的 UTC 瞬时；输入解析不了时返回 `undefined`（不猜）
 */
export function nextWeeklyRegimeDueAt(asOfIso: string, timeZone: string): string | undefined {
  const asOfMs = Date.parse(asOfIso)
  if (!Number.isFinite(asOfMs)) return undefined
  const today = zonedParts(asOfMs, timeZone)
  for (let addDays = 0; addDays <= 8; addDays++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + addDays))
    // 0 = 周日、1 = 周一。只认周一。
    if (date.getUTCDay() !== 1) continue
    const candidate = utcOfZonedWallClock(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), 8, timeZone)
    if (candidate > asOfMs) return new Date(candidate).toISOString()
  }
  return undefined
}

/** 到期距生成还有多少毫秒（给「窗口是否足够长」这类判据用）；算不出给 `undefined`。 */
export function weeklyRegimeHorizonMs(asOfIso: string, dueAtIso: string): number | undefined {
  const asOfMs = Date.parse(asOfIso)
  const dueMs = Date.parse(dueAtIso)
  if (!Number.isFinite(asOfMs) || !Number.isFinite(dueMs)) return undefined
  return dueMs - asOfMs
}
