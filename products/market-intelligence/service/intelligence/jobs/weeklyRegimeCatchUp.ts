/**
 * 周档补跑（Chief 2026-12-14）：到点那一刻程序不在，就不该让这一周凭空少一份判断。
 *
 * 规则只有三条，全部由**本周的键**推出来（不新开记录表、不新增作业）：
 * 1. 本周的键 `market-state.weekly.<ISO周>` 已有运行 → 不排（同一周只跑一次）；
 * 2. 现在还没到**本周一 08:00（读者时区）** → 不排（到点由 cron 自己跑）；
 * 3. 已过点且键不存在 → 补跑一次：与定时那一跳**同一个键、同一个 moduleId、同一个原因码**。
 *
 * 「本周一 08:00」不另算一遍：它等于「下一个周一 08:00」往前一周，而那个函数
 * （`nextWeeklyRegimeDueAt`）已经是全仓唯一实现，改时区/夏令时都只改那一处。
 */
import { nextWeeklyRegimeDueAt } from '../analysis/weeklyRegimeDueAt'
import { marketStateWeeklyTriggerKey } from './marketStateWeeklyRegimeJob'

export type WeeklyCatchUpDecision =
  | Readonly<{ action: 'enqueue'; triggerKey: string; weekDueAt: string; reason: 'startup-catch-up' }>
  | Readonly<{ action: 'skip'; reason: 'already-ran' | 'not-due' | 'invalid-clock'; triggerKey?: string }>

const WEEK_MS = 7 * 86_400_000

export function decideWeeklyCatchUp(input: Readonly<{
  now: Date
  timeZone: string
  /** 这一周的键是不是已经有运行（仓库里查，不看内存）。 */
  hasRunThisWeek: (triggerKey: string) => boolean
}>): WeeklyCatchUpDecision {
  if (!Number.isFinite(input.now.getTime())) return { action: 'skip', reason: 'invalid-clock' }
  const triggerKey = marketStateWeeklyTriggerKey(input.now)
  if (input.hasRunThisWeek(triggerKey)) return { action: 'skip', reason: 'already-ran', triggerKey }
  const nextDue = nextWeeklyRegimeDueAt(input.now.toISOString(), input.timeZone)
  if (nextDue === undefined) return { action: 'skip', reason: 'invalid-clock', triggerKey }
  /**
   * 「本周一 08:00」= 与**现在**同一 ISO 周的那个周一 08:00。
   *
   * `nextWeeklyRegimeDueAt` 给的是「下一个」周一 08:00：如果它落在同一周（现在是周一的零点几分、
   * 还没到 08:00），那本周的那个点**还没到**；落在下一周时，减一周才是本周那个点。
   */
  const weekDueAt = marketStateWeeklyTriggerKey(new Date(nextDue)) === triggerKey
    ? nextDue
    : new Date(Date.parse(nextDue) - WEEK_MS).toISOString()
  if (input.now.toISOString() < weekDueAt) return { action: 'skip', reason: 'not-due', triggerKey }
  return { action: 'enqueue', triggerKey, weekDueAt, reason: 'startup-catch-up' }
}
