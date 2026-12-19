import type { MarketCalendarMonthRead } from '@capabilities/event-watch/ui'
import { useEffect, useRef, useState } from 'react'
import { crossAssetEventLines, optionsExpiryEventNameKey, type CrossAssetEventLine, type CrossAssetEventLineSource } from './crossAssetEventLines'
import { crossAssetMarketEventSources, officialEventKeysInWindow } from './crossAssetMarketEventLines'

/**
 * The window's high-importance calendar events, reduced to the lines the chart draws.
 *
 * Read by the calendar's own month route, because that is the only query it has: one call per calendar
 * month the window crosses, enumerated below rather than assumed to be "first and last". 那个假设只在
 * 窗口不跨第三个月时成立；一旦成立不了，被跳过的那一个月的事件会被静默丢掉（评审 be5e5e55 的 ⑥）。
 * costs the lines and nothing else — the curves are already on screen, and a calendar that did not
 * answer must never take them away.
 *
 * The month an event was **read from** travels with it, because that is what the page re-reads the
 * event by: an event scheduled on the 30th and detected after midnight belongs to the earlier month,
 * and the Agent's facts are read by the month the calendar filed the event under.
 */
export type CrossAssetEventLines = Readonly<{
  lines: readonly CrossAssetEventLine[]
  collapsed: number
  months: Readonly<Record<string, string>>
}>

/** Nothing read yet, or a calendar that failed: no lines, and nothing to collapse. */
export const emptyCrossAssetEventLines: CrossAssetEventLines = Object.freeze({ lines: [], collapsed: 0, months: {} })

export function useCrossAssetEventLines({ calendar, readCalendarMonth, eventTitles, familyNames, labelSeparator, windowStart, windowEnd, asOf }: Readonly<{
  /** The official calendar, read by month: the only place this panel learns what was published. */
  calendar?: Readonly<{ queryMonth: (input: { month: string; asOf: string }) => Promise<unknown> }>
  /**
   * The 0xRouter route, read by month and paged, injected by the page (which owns the locale).
   *
   * Both routes feed the lines: the official one carries nine release families, the provider carries
   * the rest of the US data calendar, and a day whose releases came through the provider alone would
   * otherwise show nothing. Optional: without it the chart draws the official rows only.
   */
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  /**
   * The calendar's title vocabulary, handed down by the page. Without it the key is shown rather
   * than a name invented here, which would be a second list of event names and would drift.
   */
  eventTitles?: Record<string, string>
  /**
   * 发布族 id → 读者语言的族名（同一分钟同族多测度只出一个名字）。缺席就不合并：宁可多列一个测度，
   * 也不许把组 id 露给读者。
   */
  familyNames?: Readonly<Record<string, string>>
  /** 多个名字之间的分隔符（由文案给：写死顿号会让英文界面出现「A、B」）。 */
  labelSeparator?: string
  windowStart?: string
  windowEnd?: string
  asOf?: string
}>): CrossAssetEventLines {
  const [lines, setLines] = useState<CrossAssetEventLines>(emptyCrossAssetEventLines)
  /**
   * The instant the read is scoped by, kept fresh without being a dependency of the read.
   *
   * The snapshot's `asOf` moves every second while `windowStart`/`windowEnd` move once per five-minute
   * bar. Depending on `asOf` therefore re-read the calendar — a month query per month, on both routes
   * — once a second, for a window that had not changed at all. The window is what the lines are about,
   * so the window is what triggers a read; the instant only ever bounds it.
   */
  const readAsOf = useRef(asOf)
  readAsOf.current = asOf
  useEffect(() => {
    const asOf = readAsOf.current
    const officialCalendar = calendar
    if (!windowStart || !windowEnd || !asOf) return
    let current = true
    const months = calendarMonthsBetween(windowStart, windowEnd)
    // Each page keeps the month it was asked for, so a line can say which month it belongs to.
    void Promise.all(months.map(async (month, index) => {
      const official = month
      return {
        month: months[index] ?? official,
        page: officialCalendar === undefined
          ? undefined
          : await officialCalendar.queryMonth({ month: official, asOf }).catch(() => undefined),
        // 读入口给的是整页（事件 + 来源状态）；这里只要事件，来源状态归抽屉。
        market: (await readCalendarMonth?.(month, asOf).catch(() => null))?.events ?? null
      }
    }))
      .then(pages => {
        if (!current) return

        const events: CrossAssetEventLineSource[] = []
        const monthsByEventKey: Record<string, string> = {}
        for (const { month, page } of pages) {
          const wireEvents = (page as { events?: readonly Record<string, unknown>[] } | undefined)?.events ?? []
          for (const event of wireEvents) {
            const atMs = Date.parse(String(event.publishedAt ?? event.scheduledAt ?? ''))
            const titleKey = String(event.titleKey ?? '')
            if (!Number.isFinite(atMs) || titleKey.length === 0) continue
            const eventKey = String(event.eventKey ?? `${titleKey}:${atMs}`)
            monthsByEventKey[eventKey] = month
            // 期权到期的 `titleKey` 就是概念键；它没有重要性等级，名字走 `eventTitles` 里那一条。
            const expiry = titleKey === optionsExpiryEventNameKey
            events.push({
              eventKey,
              titleKey,
              // 指标码透传：官方行有 `eventNameKey` 就带，没有就退回 `titleKey`（已注册发布键）。
              ...(typeof event.eventNameKey === 'string' && event.eventNameKey.length > 0
                ? { eventNameKey: event.eventNameKey }
                : {}),
              title: eventTitles?.[titleKey] ?? titleKey,
              countryCode: typeof event.countryCode === 'string' ? event.countryCode : null,
              importance: expiry ? 'unrated' : event.importance === 'high' ? 'high' : event.importance === 'low' ? 'low' : 'medium',
              eventType: event.eventType === 'financial-event' || event.eventType === 'central-bank-activity' ? event.eventType : 'economic-indicator',
              lifecycleState: event.lifecycleState === 'released' ? 'released' : event.lifecycleState === 'cancelled' ? 'cancelled' : 'scheduled',
              atMs,
              source: event.source === 'market' ? 'market' : 'official',
              ...(expiry ? { kind: 'expiry' as const } : {})
            })
          }
        }
        // The provider's own events join them, minus the ones the official route already draws: a
        // release the calendar has as an official row is that row, however differently the two routes
        // name it. Their month travels the same way, so a click re-reads the event where it was filed.
        // 只有**会被画出**的官方行才算"官方已经画了这条"：用整月的官方键去去重，会把窗口外的官方行
        // 也当成已画，于是 provider 的那条被吞掉、这条发布在图上整个消失（独立评审 be5e5e55 的 ⑤）。
        const asOfMs = Date.parse(asOf)
        const officialKeys = officialEventKeysInWindow(events, Date.parse(windowStart), Date.parse(windowEnd))
        for (const { month, market } of pages) {
          for (const source of crossAssetMarketEventSources(market ?? [], officialKeys)) {
            monthsByEventKey[source.eventKey] = month
            events.push(source)
          }
        }
        setLines({
          ...crossAssetEventLines({
            ...(familyNames === undefined ? {} : { familyNames }),
            ...(labelSeparator === undefined ? {} : { separator: labelSeparator }),
            // 期权到期**到点就算发生**：日历不发布它，所以它的虚实不读发布状态，只按时刻判
            // （用户 2026-11-27：「刚刚经历了期权到期」——那一刻之后还画成「未到」就是把已发生说成未来）。
            events: events.map(event => event.kind !== 'expiry' || !Number.isFinite(asOfMs)
              ? event
              : { ...event, lifecycleState: event.atMs <= asOfMs ? 'released' as const : 'scheduled' as const }),
            fromMs: Date.parse(windowStart), toMs: Date.parse(windowEnd)
          }),
          months: monthsByEventKey
        })
      })
      .catch(() => { if (current) setLines(emptyCrossAssetEventLines) })
    return () => { current = false }
    // `asOf` is deliberately absent: it moves every second while the window moves every five minutes
    // (see `readAsOf`), and re-reading two months of two calendars per second is not a read anyone asked for.
  }, [calendar, eventTitles, readCalendarMonth, windowEnd, windowStart])
  return lines
}

/**
 * 窗口跨过的**每一个**自然月（含首尾）。
 *
 * 按窗口逐个枚举，而不是"首尾两个月"：后者只在窗口不跨第三个月时成立，一旦成立不了，被跳过的那
 * 一个月的事件竖线会整段消失，而且没有任何提示。
 */
export function calendarMonthsBetween(fromIso: string, toIso: string): readonly string[] {
  const months: string[] = []
  const [fromYear, fromMonth] = fromIso.slice(0, 7).split('-').map(Number)
  const [toYear, toMonth] = toIso.slice(0, 7).split('-').map(Number)
  if (![fromYear, fromMonth, toYear, toMonth].every(value => Number.isSafeInteger(value))) return months
  for (let year = fromYear, month = fromMonth; year < toYear || (year === toYear && month <= toMonth);) {
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`)
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  return months
}
