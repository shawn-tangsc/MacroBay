/**
 * 结构日窗口（用户 2026-12-26 定：按事件 × 相位 × 影响面，窗口内才提醒）。
 *
 * 日期只读同目录的 `marketStructureSchedule`（唯一算法），这里不重算日期。
 * 现有规则里罗素年度重构、MSCI 季度调整还是 single 行：本文件按它们的既定口径展开为
 * 执行（当日收盘 16:00 ET）与生效（下一交易日开盘 09:30 ET），不改日历行；等这两条规则
 * 在 event-watch 里补成多相位后，这里只消费现成 phase。
 *
 * 触发时点（用户 2026-12-26 定）：
 * - 执行：收盘前 60 分钟出预案，收盘后 15 分钟复盘；
 * - 生效：开盘前 60 分钟出预案，开盘后 15 分钟复盘；
 * - 公告：公告后 15 分钟出一次预案（纳指 100 年度重排）。
 * 只给触发时点，可驱动与否由辰龙判断；本文件不触发 AI 分析。
 */
import { nextUsEquityTradingDay } from './tradingDayCalendar'
import { marketStructureSchedule } from './marketStructureSchedule'
import type { MarketStructureDay } from './marketStructureSchedule'

export type StructureWindowReminder = Readonly<{
  key: string
  /** 稳定事件键：`structure:<ruleId>:<day>:<phase>`，供结构日预案的触发与读取共用。 */
  eventKey: string
  ruleId: string
  day: string
  phase: 'announcement' | 'execution' | 'effective'
  title: string
  phaseLabel: '公告' | '执行' | '生效'
  /** 事件 × 相位 的影响面（给结构日预案题面用；不是买卖结论）。 */
  impact: string
  /** 相位真正发生的市场时刻（执行＝16:00 ET；生效＝09:30 ET；公告＝16:00 ET 收盘后）。 */
  phaseAt: string
  /** 预案触发点：执行收盘前 60 分钟 / 生效开盘前 60 分钟 / 公告后 15 分钟。 */
  planAt: string
  /** 复盘触发点：相位发生后 15 分钟；公告没有复盘（公告本身就是预案时点）。 */
  conclusionAt?: string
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
  const make = (
    actualDay: string, actualPhase: StructureWindowReminder['phase'], phaseLabel: StructureWindowReminder['phaseLabel'],
    window: Readonly<{ windowStart: string; windowEnd: string }>,
    phaseAt: string, planAt: string, conclusionAt?: string
  ): StructureWindowReminder => {
    const eventKey = `structure:${ruleId}:${actualDay}:${actualPhase}`
    return {
      key: `${ruleId}:${actualDay}:${actualPhase}`, eventKey, ruleId, day: actualDay, phase: actualPhase,
      title, phaseLabel, impact: impactOf(ruleId), phaseAt, planAt, ...window,
      ...(conclusionAt === undefined ? {} : { conclusionAt })
    }
  }
  if (ruleId === 'market.index-rebalance-annual' && phase === 'announcement') {
    const effectiveDay = nextUsEquityTradingDay(day) ?? day
    return [make(day, 'announcement', '公告', {
      windowStart: easternWallToInstant(day, 16, 0),
      windowEnd: easternWallToInstant(effectiveDay, 9, 30)
    }, easternWallToInstant(day, 16, 0), easternWallToInstant(day, 16, 15))]
  }
  if (phase === 'single' && EXPAND_SINGLE_TO_EXECUTION_AND_EFFECTIVE.has(ruleId)) {
    const effectiveDay = nextUsEquityTradingDay(day)
    if (effectiveDay === undefined) return []
    return [
      make(day, 'execution', '执行', windowOf(day, 15, 0, 16, 15),
        easternWallToInstant(day, 16, 0), easternWallToInstant(day, 15, 0), easternWallToInstant(day, 16, 15)),
      make(effectiveDay, 'effective', '生效', windowOf(effectiveDay, 9, 30, 10, 30),
        easternWallToInstant(effectiveDay, 9, 30), easternWallToInstant(effectiveDay, 8, 30), easternWallToInstant(effectiveDay, 9, 45))
    ]
  }
  if (phase === 'effective') {
    return [make(day, 'effective', '生效', windowOf(day, 9, 30, 10, 30),
      easternWallToInstant(day, 9, 30), easternWallToInstant(day, 8, 30), easternWallToInstant(day, 9, 45))]
  }
  if (phase === 'execution' || phase === 'single') {
    return [make(day, 'execution', '执行', windowOf(day, 15, 0, 16, 15),
      easternWallToInstant(day, 16, 0), easternWallToInstant(day, 15, 0), easternWallToInstant(day, 16, 15))]
  }
  return []
}

/**
 * 结构日机制（用户 2026-12-26 定稿）：只写改变了什么、影响谁、在哪个时点；
 * 不写方向中性/不决定方向/影响大小这类空判断，没有可验证统计就不写倍数与样本。
 */
function impactOf(ruleId: string): string {
  if (ruleId === 'market.quad-witching') {
    return '期货与期权同刻到期，展期与对冲集中在收盘；成交和波动放大，主要影响执行价、滑点和尾盘成交。'
  }
  if (ruleId === 'market.index-rebalance-quarterly') {
    return '被动资金在执行日收盘按收盘价调仓，生效日开盘新权重生效；成分与权重变化股成交放大、点差和冲击成本上升。'
  }
  if (ruleId === 'market.index-rebalance-annual') {
    return '公告后市场提前交易预期；执行日收盘集中换仓、生效日开盘新权重生效；被增删的成分股影响最明显。'
  }
  if (ruleId === 'market.index-reconstitution-annual') {
    return '执行日收盘与生效日开盘是主要窗口；小盘成分股的流动性与点差变化更明显。'
  }
  return '被动资金尾盘调仓，成分股成交放大。'
}

/** 回看 32 天、向后约两个月内的全部结构日窗口（按优先级与窗口开始时间排序）。 */
export function structureWindowReminders(nowMs: number): readonly StructureWindowReminder[] {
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
    reminders.push(...reminderOf(entry.ruleId, entry.day, entry.phase, title))
  }
  return reminders.sort((left, right) => {
    const priority = RULE_PRIORITY.indexOf(left.ruleId) - RULE_PRIORITY.indexOf(right.ruleId)
    return priority !== 0 ? priority : Date.parse(left.windowStart) - Date.parse(right.windowStart)
  })
}

/** 当前时刻落在哪个结构日窗口里（只返回窗口内的，按上面排序）。 */
export function activeStructureWindowReminders(nowMs: number): readonly StructureWindowReminder[] {
  return structureWindowReminders(nowMs).filter((reminder) =>
    nowMs >= Date.parse(reminder.windowStart) && nowMs < Date.parse(reminder.windowEnd))
}
