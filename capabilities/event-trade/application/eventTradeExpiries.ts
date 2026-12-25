/**
 * 辰龙 · 月度/季度到期日程读口（只读）。
 *
 * 读 event-watch 公开月历页的 `optionsExpiry`，只留 `series` 里 `period === 'month'` 的到期档：
 * 3/6/9/12 月是季度大到期，其余月份是月度到期。日/周到期不进（用户 2026-12-26）。
 * 读不到（未接线 / 页不可用 / 该月没有可读到到期档）= `unavailable`，不伪造成「没有到期」。
 */
import type { EventTradeExpiriesView, EventTradeExpiryItem } from '../contracts/eventTradeExpiries'
import { queryEventTradeMarketCalendarMonth } from './macroReleases'

export type EventTradeExpiriesQuery = Readonly<{ from: string; to: string; asOf: string }>

const QUARTER_MONTHS: ReadonlySet<string> = new Set(['03', '06', '09', '12'])

function isValidInput(value: unknown): value is EventTradeExpiriesQuery {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.some((key) => !['from', 'to', 'asOf'].includes(key))) return false
  if (typeof record.from !== 'string' || typeof record.to !== 'string' || typeof record.asOf !== 'string') return false
  const from = Date.parse(record.from)
  const to = Date.parse(record.to)
  return Number.isFinite(from) && Number.isFinite(to) && from <= to && Number.isFinite(Date.parse(record.asOf))
}

function monthsBetween(from: string, to: string): readonly string[] {
  const start = new Date(from)
  const end = new Date(to)
  const months: string[] = []
  let year = start.getUTCFullYear()
  let month = start.getUTCMonth()
  const endYear = end.getUTCFullYear()
  const endMonth = end.getUTCMonth()
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month + 1).padStart(2, '0')}`)
    month += 1
    if (month > 11) { month = 0; year += 1 }
  }
  return months
}

export function queryEventTradeExpiries(input: unknown): EventTradeExpiriesView {
  if (!isValidInput(input)) return { state: 'unavailable', reason: 'invalid-request' }
  const fromMs = Date.parse(input.from)
  const toMs = Date.parse(input.to)
  const items: EventTradeExpiryItem[] = []
  for (const month of monthsBetween(input.from, input.to)) {
    const page = queryEventTradeMarketCalendarMonth({ month, locale: 'zh', asOf: input.asOf })
    if (page.state !== 'available') return { state: 'unavailable', reason: 'query-unavailable' }
    if (page.optionsExpiry === undefined) return { state: 'unavailable', reason: 'query-unavailable' }
    let foundMonthly = false
    for (const entry of page.optionsExpiry) {
      const series = entry.series?.find((candidate) => candidate.period === 'month')
      if (series === undefined) continue
      foundMonthly = true
      const atMs = Date.parse(series.scheduledAt)
      if (!Number.isFinite(atMs) || atMs < fromMs || atMs > toMs) continue
      const monthOfDay = entry.day.slice(5, 7)
      items.push(Object.freeze({
        day: entry.day,
        at: series.scheduledAt,
        kind: QUARTER_MONTHS.has(monthOfDay) ? 'quarterly' as const : 'monthly' as const
      }))
    }
    if (!foundMonthly) return { state: 'unavailable', reason: 'query-unavailable' }
  }
  items.sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
  return { state: 'available', asOf: input.asOf, items: Object.freeze(items) }
}
