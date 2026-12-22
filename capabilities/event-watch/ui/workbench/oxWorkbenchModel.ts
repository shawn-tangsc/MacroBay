import { calendarDisplayDate, calendarDisplayTime } from '../calendar/economicCalendarDayModel'
import type { OxWorkbenchText } from '../../i18n/oxWorkbenchText'
import type { OxWorkbenchEvent } from './useOxWorkbenchLive'

export type OxQueueRow = Readonly<{
  key: string
  time: string
  dayLabel: string
  region: string
  name: string
  priority: 'p1' | 'p2' | 'phi' | null
  status: 'wait' | 'done'
  note: string
  link: boolean
}>

function priorityOf(event: OxWorkbenchEvent): OxQueueRow['priority'] {
  if (event.tier === 1) return 'p1'
  if (event.tier === 2) return 'p2'
  // 未分级（没进分级表 / 没有码）不是二级；来源重要性高才标「高」，其余不挂标签
  if (event.tier === undefined && event.importance === 'high') return 'phi'
  return null
}

function fill(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? ''))
}

export function countdownNote(minutes: number, t: OxWorkbenchText['queue']): string {
  if (minutes < 1) return t.underMinute
  if (minutes < 60) return fill(t.minutesOnly, { minutes })
  return fill(t.hoursMinutes, { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

/** 未来 24 小时发布队列：真实日历事件里落在 (now, now+24h] 的那些，按时刻排序。 */
export function queueRowsOf(
  events: readonly OxWorkbenchEvent[],
  nowIso: string,
  timeZone: string,
  t: OxWorkbenchText
): readonly OxQueueRow[] {
  const nowMs = Date.parse(nowIso)
  if (!Number.isFinite(nowMs)) return []
  const today = calendarDisplayDate(nowIso, timeZone)
  const endMs = nowMs + 24 * 60 * 60 * 1_000
  return events
    // 只显示重要的发布：一二级指标 + 高重要性事件；没分级/低重要性/三级不混进队列
    .filter((event) => event.tier === 1 || event.tier === 2 || event.importance === 'high')
    .filter((event): event is OxWorkbenchEvent & { scheduledAt: string } => {
      if (event.scheduledAt === undefined) return false
      const at = Date.parse(event.scheduledAt)
      return Number.isFinite(at) && at > nowMs && at <= endMs && event.lifecycleState !== 'cancelled'
    })
    .sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt))
    .map((event) => {
      const at = Date.parse(event.scheduledAt)
      const day = calendarDisplayDate(event.scheduledAt, timeZone)
      return {
        key: event.key,
        time: calendarDisplayTime(event.scheduledAt, timeZone),
        dayLabel: day === today ? '' : t.queue.tomorrow,
        region: event.countryName ?? t.queue.unknownRegion,
        name: event.title,
        priority: priorityOf(event),
        status: event.lifecycleState === 'released' ? 'done' : 'wait',
        note: countdownNote(Math.ceil((at - nowMs) / 60_000), t.queue),
        link: true
      }
    })
}

export type OxDayRow = Readonly<{
  key: string
  time: string
  region: string
  name: string
  kind: string
  status: 'scheduled' | 'released'
}>

export type OxDayGroup = Readonly<{
  key: 'tier1' | 'tier2' | 'high' | 'rest'
  title: string
  rows: readonly OxDayRow[]
}>

export function eventsOfDay(events: readonly OxWorkbenchEvent[], day: string): readonly OxWorkbenchEvent[] {
  return events.filter((event) => event.day === day)
}

/** 选中那一天的事件清单：按一级 / 二级 / 高重要性 / 其余分组（一类只出一组）。 */
export function dayGroupsOf(
  events: readonly OxWorkbenchEvent[],
  day: string,
  timeZone: string,
  t: OxWorkbenchText
): readonly OxDayGroup[] {
  const list = eventsOfDay(events, day)
  const bucket = { tier1: [] as OxWorkbenchEvent[], tier2: [] as OxWorkbenchEvent[], high: [] as OxWorkbenchEvent[], rest: [] as OxWorkbenchEvent[] }
  for (const event of list) {
    if (event.tier === 1) bucket.tier1.push(event)
    else if (event.tier === 2) bucket.tier2.push(event)
    else if (event.importance === 'high') bucket.high.push(event)
    else bucket.rest.push(event)
  }
  const kindOf = (event: OxWorkbenchEvent): string =>
    event.category === 'economic-indicator' ? t.events.kind.economic
      : event.category === 'financial-event' ? t.events.kind.financial : t.events.kind.centralBank
  const rowsOf = (items: readonly OxWorkbenchEvent[]): readonly OxDayRow[] => [...items]
    .sort((a, b) => (a.scheduledAt ?? `${a.day}T00:00:00.000Z`).localeCompare(b.scheduledAt ?? `${b.day}T00:00:00.000Z`))
    .map((event) => ({
      key: event.key,
      time: event.scheduledAt === undefined ? t.events.timeUnknown : calendarDisplayTime(event.scheduledAt, timeZone),
      region: event.countryName ?? t.queue.unknownRegion,
      name: event.title,
      kind: kindOf(event),
      status: event.lifecycleState === 'released' || event.actual !== undefined ? 'released' : 'scheduled'
    }))
  const defs: readonly Readonly<{ key: OxDayGroup['key']; items: readonly OxWorkbenchEvent[]; template: string }>[] = [
    { key: 'tier1', items: bucket.tier1, template: t.events.groupTier1 },
    { key: 'tier2', items: bucket.tier2, template: t.events.groupTier2 },
    { key: 'high', items: bucket.high, template: t.events.groupHigh },
    { key: 'rest', items: bucket.rest, template: t.events.groupRest }
  ]
  return defs.filter((def) => def.items.length > 0).map((def) => ({
    key: def.key,
    title: fill(def.template, { count: def.items.length }),
    rows: rowsOf(def.items)
  }))
}

/** 日历格子里只写主要事件（一级 / 二级 / 高重要性 / 非经济指标事件），与产品日历的取舍同向。 */
export function calendarItemVisible(event: OxWorkbenchEvent): boolean {
  if (event.category !== 'economic-indicator') return true
  if (event.tier === 1 || event.tier === 2) return true
  if (event.tier === undefined || event.tier === null) return event.importance === 'high'
  return false
}

export type OxMonthCell = Readonly<{ day: string; dayNumber: string; inMonth: boolean }>

export function monthCells(month: string): readonly OxMonthCell[] {
  const [year, index] = month.split('-').map(Number) as [number, number]
  const first = new Date(Date.UTC(year, index - 1, 1))
  const offset = (first.getUTCDay() + 6) % 7 // 周一为一周起点
  const cells: OxMonthCell[] = []
  for (let i = 0; i < 42; i += 1) {
    const date = new Date(Date.UTC(year, index - 1, 1 - offset + i))
    const day = date.toISOString().slice(0, 10)
    cells.push({ day, dayNumber: day.slice(8), inMonth: day.startsWith(`${month}-`) })
  }
  return cells
}

export function monthTitleOf(month: string, template: string): string {
  if (template.includes('{monthName}')) {
    const [year, index] = month.split('-').map(Number) as [number, number]
    const name = new Date(Date.UTC(year, index - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
    return template.replace('{monthName}', name).replace('{year}', String(year))
  }
  const [year, index] = month.split('-').map(Number) as [number, number]
  return template.replace('{year}', String(year)).replace('{month}', String(index))
}

export function dayTitleOf(day: string, template: string): string {
  return template.replace('{day}', day)
}
