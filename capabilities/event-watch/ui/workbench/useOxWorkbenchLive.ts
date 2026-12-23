import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { countryNameOf, tierOfMetricKey } from '@capabilities/event-watch/browser'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { useVisibleInterval } from '@platform/ui/shell/useVisibleInterval'

import { providerLifecycleState } from '../../contracts/marketCalendarEventLifecycle'
import { calendarDayForMonth, calendarDisplayDate, calendarDisplayTime, marketEventCalendarDay } from '../calendar/economicCalendarDayModel'
import { withoutOfficialDuplicates } from '../calendar/calendarCardEventProjection'
import { readMonthOnce } from '../calendar/monthReadOnce'
import calendarPortalText from '../economic-calendar/calendarPortalText.json'
import { macroEconomicCalendarClient } from '../read/macroEconomicCalendarClient'
import { marketCalendarClient } from '../read/marketCalendarClient'

export type OxWorkbenchEvent = Readonly<{
  key: string
  title: string
  countryName?: string
  category: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  importance?: 'high' | 'medium' | 'low'
  tier?: 1 | 2 | 3 | null
  lifecycleState: 'scheduled' | 'released' | 'cancelled'
  scheduledAt?: string
  day: string
  actual?: string
  consensus?: string
}>

export type OxWorkbenchUnmapped = Readonly<{
  key: string
  title: string
  day: string
  time?: string
  countryName?: string
  kind: string
}>

export type OxWorkbenchLive = Readonly<{
  state: 'loading' | 'ready' | 'error'
  events: readonly OxWorkbenchEvent[]
  unmapped: readonly OxWorkbenchUnmapped[]
  month: string
  selectedDay: string
  today: string
  asOf: string
  timeZone: string
  prevMonth: () => void
  nextMonth: () => void
  thisMonth: () => void
  refresh: () => void
  selectDay: (day: string) => void
}>

function shiftMonth(month: string, delta: number): string {
  const [year, index] = month.split('-').map(Number) as [number, number]
  const total = year * 12 + (index - 1) + delta
  const nextYear = Math.floor(total / 12)
  const nextIndex = (total % 12 + 12) % 12 + 1
  return `${nextYear}-${String(nextIndex).padStart(2, '0')}`
}

function nextMonthOf(month: string): string {
  return shiftMonth(month, 1)
}

/** 工作台的真实日历/队列数据：读官方月读 + 市场月读（走同一份按月读与去重投影）。 */
export function useOxWorkbenchLive(): OxWorkbenchLive {
  const language = useShellLanguage()
  const timeZone = useShellTimeZone()
  const locale: 'zh' | 'en' = language === 'en-US' ? 'en' : 'zh'
  const [asOf, setAsOf] = useState(() => new Date().toISOString())
  const today = calendarDisplayDate(asOf, timeZone)
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [selectedDay, setSelectedDay] = useState(() => today)
  const [events, setEvents] = useState<readonly OxWorkbenchEvent[]>([])
  const [unmapped, setUnmapped] = useState<readonly OxWorkbenchUnmapped[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reloadKey, setReloadKey] = useState(0)
  // 月读带快照上界 `asOf`：采集在当天回填后，旧 asOf 会把新写入的行滤掉（今天的 PCE 就这样消失）。
  // 页面可见时每分钟推进一次快照时刻，让日历、队列与事件清单跟上库里的变化。
  useVisibleInterval(60_000, () => { setAsOf(new Date().toISOString()) })
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])
  useEffect(() => {
    let active = true
    setState((current) => current === 'ready' ? 'ready' : 'loading')
    const portalEvents = (locale === 'en' ? calendarPortalText['en-US'] : calendarPortalText['zh-CN']).events as Record<string, string>
    const months = [month, nextMonthOf(month)]
    void Promise.all(months.map(async (target) => {
      const [official, market, rawUnmapped] = await Promise.all([
        macroEconomicCalendarClient.queryMonth({ month: target, asOf }),
        readMonthOnce(marketCalendarClient, { month: target, locale, asOf }, reloadKey > 0 ? { retry: true } : undefined),
        marketCalendarClient.queryUnmappedMonth({ month: target, locale: language }).catch(() => undefined)
      ])
      return { target, official, market, rawUnmapped }
    })).then((pages) => {
      if (!active) return
      const out: OxWorkbenchEvent[] = []
      const unmappedOut: OxWorkbenchUnmapped[] = []
      let officialOk = true
      let marketOk = true
      for (const page of pages) {
        if (page.official.state !== 'available') officialOk = false
        if (page.market === null) marketOk = false
        const officialRows = page.official.state === 'available'
          ? withoutOfficialDuplicates(page.official.events, page.market?.events ?? [])
          : []
        for (const view of officialRows) {
          if (!view.scheduledDate.startsWith(page.target)) continue
          const countryName = countryNameOf(view.countryCode, locale) ?? view.countryCode
          out.push({
            key: `official:${view.eventKey}`,
            title: portalEvents[view.titleKey] ?? view.titleKey,
            countryName,
            category: 'economic-indicator',
            ...(view.importance === undefined ? {} : { importance: view.importance }),
            lifecycleState: view.lifecycleState,
            ...(view.scheduledAt === undefined ? {} : { scheduledAt: view.scheduledAt }),
            day: view.scheduledAt === undefined ? view.scheduledDate : calendarDisplayDate(view.scheduledAt, timeZone),
            ...(view.actual?.displayValue === undefined ? {} : { actual: view.actual.displayValue }),
            ...(view.consensus?.displayValue === undefined ? {} : { consensus: view.consensus.displayValue })
          })
        }
        if (page.rawUnmapped?.state === 'available') {
          for (const entry of page.rawUnmapped.items) {
            if (entry.scheduledDate.slice(0, 7) !== page.target) continue
            const name = entry.countryCode === undefined ? undefined : countryNameOf(entry.countryCode, locale)
            unmappedOut.push({
              key: entry.key,
              title: entry.title,
              day: entry.scheduledAt === undefined ? entry.scheduledDate : calendarDisplayDate(entry.scheduledAt, timeZone),
              ...(entry.scheduledAt === undefined ? {} : { time: calendarDisplayTime(entry.scheduledAt, timeZone) }),
              ...(name === undefined || name === null ? {} : { countryName: name }),
              kind: entry.eventType
            })
          }
        }
        for (const event of page.market?.events ?? []) {
          const tier = event.eventNameKey === undefined
            ? null
            : (tierOfMetricKey(event.eventNameKey) ?? null)
          const name = countryNameOf(event.countryCode ?? '', locale) ?? event.countryName
          out.push({
            key: `market:${event.eventKey}`,
            title: event.title,
            ...(name === undefined || name === null ? {} : { countryName: name }),
            category: event.eventType,
            ...(event.importance === undefined ? {} : { importance: event.importance }),
            tier,
            lifecycleState: providerLifecycleState({ providerActual: event.providerActual ?? null }),
            scheduledAt: event.scheduledAt,
            day: marketEventCalendarDay(event, timeZone),
            ...(event.providerActual?.displayValue === undefined ? {} : { actual: event.providerActual.displayValue }),
            ...(event.consensus?.displayValue === undefined ? {} : { consensus: event.consensus.displayValue })
          })
        }
      }
      if (!officialOk && !marketOk && out.length === 0) {
        setEvents([])
        setState('error')
        return
      }
      out.sort((a, b) => {
        const at = a.scheduledAt ?? `${a.day}T00:00:00.000Z`
        const bt = b.scheduledAt ?? `${b.day}T00:00:00.000Z`
        if (at !== bt) return at.localeCompare(bt)
        return a.title.localeCompare(b.title)
      })
      setEvents(out)
      setUnmapped(unmappedOut)
      setState('ready')
    }).catch(() => {
      if (active) {
        setEvents([])
        setState('error')
      }
    })
    return () => { active = false }
  }, [month, locale, timeZone, asOf, reloadKey])

  useEffect(() => {
    // 换月后把选中日落到这个月的今天或一号（与日历抽屉同口径）。
    setSelectedDay((current) => current.startsWith(`${month}-`) ? current : calendarDayForMonth(month, today))
  }, [month, today])

  const prevMonth = useCallback(() => { setMonth((current) => shiftMonth(current, -1)) }, [])
  const nextMonth = useCallback(() => { setMonth((current) => shiftMonth(current, 1)) }, [])
  const thisMonth = useCallback(() => {
    setMonth(today.slice(0, 7))
    setSelectedDay(today)
  }, [today])
  const refresh = useCallback(() => {
    setAsOf(new Date().toISOString())
    setReloadKey((value) => value + 1)
  }, [])
  const selectDay = useCallback((day: string) => { setSelectedDay(day) }, [])

  return useMemo(() => ({
    state,
    events,
    unmapped,
    month,
    selectedDay,
    today,
    asOf,
    timeZone,
    prevMonth,
    nextMonth,
    thisMonth,
    refresh,
    selectDay
  }), [state, events, unmapped, month, selectedDay, today, asOf, timeZone, prevMonth, nextMonth, thisMonth, refresh, selectDay])
}
