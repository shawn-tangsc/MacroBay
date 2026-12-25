/**
 * 辰龙 · 结构日窗口提醒（用户 2026-12-26 定：按事件 × 相位 × 影响面，窗口内才提醒）。
 *
 * 日期只读 event-watch 的 `marketStructureSchedule`（唯一算法），这里不重算日期。
 * 现有规则里罗素年度重构、MSCI 季度调整还是 single 行：本文件按它们的既定口径展开为
 * 执行（当日收盘 16:00 ET）与生效（下一交易日开盘 09:30 ET），不改日历行；等这两条规则
 * 在 event-watch 里补成多相位后，这里只消费现成 phase。
 *
 * 只做提醒，不触发 AI 分析；窗口内才进事件队列的日程事件。
 */
import {
  marketStructureSchedule, nextUsEquityTradingDay, type MarketStructureDay
} from '@capabilities/event-watch/browser'

export type StructureWindowReminder = Readonly<{
  key: string
  title: string
  phaseLabel: '公告' | '执行' | '生效'
  windowStart: string
  windowEnd: string
}>

const SCOPE_RULES: ReadonlySet<string> = new Set([
  'market.quad-witching',
  'market.index-rebalance-quarterly',
  'market.index-rebalance-annual',
  'market.index-reconstitution-annual',
  'market.index-rebalance-mid-quarter'
])

const TITLE_BY_RULE: Readonly<Record<string, string>> = Object.freeze({
  'market.quad-witching': '四巫日',
  'market.index-rebalance-quarterly': '指数季度调整',
  'market.index-rebalance-annual': '纳指100年度重排',
  'market.index-reconstitution-annual': '罗素年度重构',
  'market.index-rebalance-mid-quarter': 'MSCI季度调整'
})

const RULE_PRIORITY: readonly string[] = Object.freeze([
  'market.quad-witching',
  'market.index-rebalance-quarterly',
  'market.index-rebalance-annual',
  'market.index-reconstitution-annual',
  'market.index-rebalance-mid-quarter'
])

/** 罗素年度重构、MSCI 季度调整在日程表里还是 single 行：这里按既定口径展开执行 + 生效。 */
const EXPAND_SINGLE_TO_EXECUTION_AND_EFFECTIVE: ReadonlySet<string> = new Set([
  'market.index-reconstitution-annual',
  'market.index-rebalance-mid-quarter'
])

const NEW_YORK = 'America/New_York'
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: NEW_YORK, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
})

function zoneWall(ms: number): Readonly<{ year: number; month: number; day: number; hour: number; minute: number }> {
  const parts = clock.formatToParts(new Date(ms))
  const value = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value ?? 'NaN')
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute') }
}

/** 美东墙上时间 → UTC 瞬时（夏令时由 Intl 算，不写死 −5/−4）。 */
function easternWallToInstant(day: string, hour: number, minute: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const guess = Date.UTC(year, month - 1, date, hour, minute)
  let instant = guess
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const wall = zoneWall(instant)
    const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute)
    instant -= wallAsUtc - guess
  }
  return new Date(instant).toISOString()
}

function windowOf(
  day: string, startHour: number, startMinute: number, endHour: number, endMinute: number
): Readonly<{ windowStart: string; windowEnd: string }> {
  return {
    windowStart: easternWallToInstant(day, startHour, startMinute),
    windowEnd: easternWallToInstant(day, endHour, endMinute)
  }
}

function reminderOf(
  ruleId: string, day: string, phase: MarketStructureDay['phase'], title: string
): readonly StructureWindowReminder[] {
  if (ruleId === 'market.index-rebalance-annual' && phase === 'announcement') {
    const effectiveDay = nextUsEquityTradingDay(day) ?? day
    const window = {
      windowStart: easternWallToInstant(day, 16, 0),
      windowEnd: easternWallToInstant(effectiveDay, 9, 30)
    }
    return [{ key: `${ruleId}:${day}:announcement`, title, phaseLabel: '公告', ...window }]
  }
  if (phase === 'single' && EXPAND_SINGLE_TO_EXECUTION_AND_EFFECTIVE.has(ruleId)) {
    const effectiveDay = nextUsEquityTradingDay(day)
    if (effectiveDay === undefined) return []
    return [
      {
        key: `${ruleId}:${day}:execution`, title, phaseLabel: '执行',
        ...windowOf(day, 15, 0, 16, 15)
      },
      {
        key: `${ruleId}:${day}:effective`, title, phaseLabel: '生效',
        ...windowOf(effectiveDay, 9, 30, 10, 30)
      }
    ]
  }
  if (phase === 'effective') {
    return [{
      key: `${ruleId}:${day}:effective`, title, phaseLabel: '生效',
      ...windowOf(day, 9, 30, 10, 30)
    }]
  }
  if (phase === 'execution' || phase === 'single') {
    return [{
      key: `${ruleId}:${day}:execution`, title, phaseLabel: '执行',
      ...windowOf(day, 15, 0, 16, 15)
    }]
  }
  return []
}

/** 当前时刻落在哪个结构日窗口里（只返回窗口内的，按窗口开始时间排序）。 */
export function activeStructureWindowReminders(nowMs: number): readonly StructureWindowReminder[] {
  if (!Number.isFinite(nowMs)) return []
  const nowDay = new Date(nowMs).toISOString().slice(0, 10)
  // 回看 32 天：公告/生效窗口跨周末或跨月时，锚点日要还在日程窗口里。
  const afterDay = new Date(Date.parse(`${nowDay}T00:00:00.000Z`) - 32 * 86_400_000).toISOString().slice(0, 10)
  const schedule = marketStructureSchedule({ afterDay, months: 3 })
  const reminders: StructureWindowReminder[] = []
  for (const entry of schedule.days) {
    if (!SCOPE_RULES.has(entry.ruleId)) continue
    const title = TITLE_BY_RULE[entry.ruleId]
    if (title === undefined) continue
    for (const reminder of reminderOf(entry.ruleId, entry.day, entry.phase, title)) {
      const start = Date.parse(reminder.windowStart)
      const end = Date.parse(reminder.windowEnd)
      if (nowMs >= start && nowMs < end) reminders.push(reminder)
    }
  }
  return reminders.sort((left, right) => {
    const leftRule = left.key.split(':')[0] ?? ''
    const rightRule = right.key.split(':')[0] ?? ''
    const priority = RULE_PRIORITY.indexOf(leftRule) - RULE_PRIORITY.indexOf(rightRule)
    return priority !== 0 ? priority : Date.parse(left.windowStart) - Date.parse(right.windowStart)
  })
}
