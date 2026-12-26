/**
 * 酉鸡 08:00 单档（`schedule.daily.open`）的节奏与瞬时计算（2026-12-26 技术契约 §5 / 产品 G2）。
 *
 * - 每天读者时区 08:00 一档（含周末/节假日）；
 * - 自动重试 2 次：08:00 → 08:05 → 08:15（`dailyAttemptOffsetsMs`）；三次都失败即当天失败，不再试；
 * - 10:00 截止（`dailyCutoffAfterMs`）：之后不发起、也不算成功发布；
 * - 不另起定时器：仍由原 slot job（5 分钟拍）问「今天这一档是否该跑了」。
 *
 * 旧三场（asia/europe/us）的覆盖函数仍在 `sessionSlotCoverage.ts`（旧记录只读、旧测试仍用），
 * 新档只走这里。
 */
import { instantForWallClock, wallClockAt } from '@platform/time/timeZoneClock'

import { marketOpenSchedulePolicy } from './sessionSlotSchedule'

export const MARKET_OPEN_SLOT_ID = 'daily' as const
export type MarketOpenSlotId = typeof MARKET_OPEN_SLOT_ID

export type SessionSlotInstant = Readonly<{
  slot: MarketOpenSlotId
  /** 该档瞬时（UTC ISO）。 */
  at: string
  atMs: number
}>

type LocalDay = Readonly<{ year: number; month: number; day: number }>

function localDayOf(instantMs: number, timeZone: string): LocalDay | null {
  const wall = wallClockAt(instantMs, timeZone)
  if (wall === null) return null
  return { year: wall.year, month: wall.month, day: wall.day }
}

/** 指定读者本地日的 08:00 瞬时；算不出返回 null（不拿 UTC 或机器时区冒充）。 */
export function dailyOpenInstantOfLocalDay(day: LocalDay, timeZone: string): SessionSlotInstant | null {
  const at = instantForWallClock({
    timeZone, year: day.year, month: day.month, day: day.day, hour: marketOpenSchedulePolicy.dailyOpenHour
  })
  if (at === null) return null
  // 春季跳过的空隙（08:00 不存在）会被挪到空隙后第一个瞬时；同一逻辑日只认一次。
  return { slot: MARKET_OPEN_SLOT_ID, at: at.toISOString(), atMs: at.getTime() }
}

/** 瞬时所在读者本地日的 08:00 档（迟到/手动刷新都用它当 `scheduledFor`）。 */
export function dailyOpenInstantFor(instant: string | number | Date, timeZone: string): SessionSlotInstant | null {
  const ms = typeof instant === 'number' ? instant : instant instanceof Date ? instant.getTime() : Date.parse(instant)
  if (!Number.isFinite(ms)) return null
  const day = localDayOf(ms, timeZone)
  return day === null ? null : dailyOpenInstantOfLocalDay(day, timeZone)
}

/** 抓取窗（默认 24h）内的每日 08:00 档，按时间升序；用于 tick 与槽位状态读口。 */
export function dailyOpenInstantsWithin(
  now: Date,
  timeZone: string,
  policy = marketOpenSchedulePolicy
): readonly SessionSlotInstant[] {
  const nowMs = now.getTime()
  if (!Number.isFinite(nowMs)) return []
  const today = localDayOf(nowMs, timeZone)
  if (today === null) return []
  const dayCount = Math.ceil(policy.dailyCatchUpWindowMs / 86_400_000) + 1
  const instants: SessionSlotInstant[] = []
  for (let offset = -dayCount; offset <= 1; offset += 1) {
    const shifted = new Date(Date.UTC(today.year, today.month - 1, today.day + offset))
    const day = { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() }
    const slot = dailyOpenInstantOfLocalDay(day, timeZone)
    if (slot === null) continue
    if (slot.atMs > nowMs || slot.atMs < nowMs - policy.dailyCatchUpWindowMs) continue
    if (instants.some((entry) => entry.atMs === slot.atMs)) continue
    instants.push(slot)
  }
  return instants.sort((left, right) => left.atMs - right.atMs)
}

export type DueDailySlotsInput = Readonly<{
  now: string
  timeZone: string
  isDelivered: (instant: SessionSlotInstant) => boolean
  isAbandoned?: (instant: SessionSlotInstant) => boolean
  policy?: typeof marketOpenSchedulePolicy
}>

/**
 * 这一拍该发起的每日档：取最新一档（不补更早的天，也不补做已过 10:00 的当天）。
 * 过截止时间（scheduledFor + 2h）之后不再发起。
 */
export function dueDailySlots(input: DueDailySlotsInput): readonly SessionSlotInstant[] {
  const policy = input.policy ?? marketOpenSchedulePolicy
  const now = new Date(input.now)
  if (!Number.isFinite(now.getTime())) return []
  const newest = dailyOpenInstantsWithin(now, input.timeZone, policy).at(-1)
  if (newest === undefined) return []
  if (now.getTime() >= newest.atMs + policy.dailyCutoffAfterMs) return []
  if (input.isDelivered(newest) || (input.isAbandoned?.(newest) ?? false)) return []
  return [newest]
}
