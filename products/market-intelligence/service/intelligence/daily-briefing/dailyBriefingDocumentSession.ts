import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { lastCompletedUsSession, usEquityCalendarDay } from '../macro-calendar/tradingDayCalendar'
import type { DailyBriefingFactPacket } from './dailyBriefingFactPacket'

/**
 * 今天的交易场所状态（schema 19）。
 *
 * **「今天」用交易所当地日历日判**，不用读者时区的今天：北京周六早上可能还是美东周五，按读者
 * 时区判会把周五判成周六，读者读到一句当天不成立的话。
 *
 * 四种日型，只有第一种不印：
 * - 交易日（含半日市之外的一切平常日）：整句不出现；
 * - 半日市：印，带交易所当地收盘时刻（「美东时间 13:00 收盘」）；
 * - 延后开市：印，没有时刻就不编；
 * - **非交易日：也印**（用户 2026-11-28 改了口径，周末不印那条作废）。读者周六打开看到的是上一场
 *   收盘，什么都不说他就会当成今天的盘。周末的原因用「周末」这个词（`weekend`），交易所确认的
 *   休市日才用源给的英文原名；两者不许互相顶替，也不编节日名、不留空括号。
 *
 * 非交易日还要带**美股读数取的是哪一天的收盘**（`readingsDate`，上一场已完成的交易时段）：
 * 「纳指 −0.08%」到底是哪天的，周末与假期尤其看不出来。
 *
 * 判据只认源给的表：表不可用就只印周末那一种（那是日历常识，不是我们编的）。名字取闭市表那次读
 * 的产物，简报**不再按年读一遍 `dayNotes`**（同一天两种叫法的来源）。
 */
export function buildSession(packet: DailyBriefingFactPacket, date: string): DailyBriefingDocument['session'] {
  const day = usEquityCalendarDay(packet.asOf) ?? date
  const closures = packet.tradingDayClosures
  const weekend = isWeekend(day)
  const readingsSession = lastCompletedUsSession(packet.asOf, closures)
  const readingsDate = readingsSession !== undefined && readingsSession !== day
    ? { readingsDate: readingsSession }
    : {}
  const named = (name: string | undefined) => (name === undefined ? {} : { name })
  if (closures === undefined) {
    // 表不可用：只有周末还能确定（那是日历常识）。休市日/早收/延后开市一律不猜。
    return weekend
      ? Object.freeze({ dayType: 'closed' as const, weekend: true as const, ...readingsDate })
      : undefined
  }
  if (closures.closed.has(day)) {
    return Object.freeze({ dayType: 'closed' as const, ...named(closures.names?.get(day)), ...readingsDate })
  }
  const closeLocal = closures.earlyClose.get(day)
  if (closeLocal !== undefined) {
    return Object.freeze({ dayType: 'early-close' as const, closeLocal, ...named(closures.names?.get(day)), ...readingsDate })
  }
  if (closures.lateOpen?.has(day)) {
    return Object.freeze({ dayType: 'late-open' as const, ...named(closures.names?.get(day)), ...readingsDate })
  }
  // 表里没有这一天、又不是周末：交易日，整句不出现。
  if (!weekend) return undefined
  return Object.freeze({ dayType: 'closed' as const, weekend: true as const, ...readingsDate })
}

/** 交易所当地日历日的周六日。只是日历常识，不是「我们替源判断开市」。 */
function isWeekend(day: string): boolean {
  const at = Date.parse(`${day}T12:00:00.000Z`)
  if (!Number.isFinite(at)) return false
  const weekday = new Date(at).getUTCDay()
  return weekday === 0 || weekday === 6
}
