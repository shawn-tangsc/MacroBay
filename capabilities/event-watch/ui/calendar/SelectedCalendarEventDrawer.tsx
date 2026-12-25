import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

import type { MacroEconomicCalendarEventView, MarketCalendarEvent, MarketCalendarOptionsExpiry, MarketCalendarSource } from '@capabilities/event-watch/browser'
import { createEconomicCalendarProjection, type EconomicCalendarEventView } from './economicCalendarModel'
import { EventDetailLayer } from './EventDetailLayer'

/** 当前选中的日历事件（结构形状；产品侧 `SelectedCalendarEvent` 与它同形）。 */
export type CalendarEventDrawerSelection = Readonly<{ eventKey: string; month: string; label: string }>

/**
 * What the drawer learned about the market observation that carries this official event.
 *
 * The pair is decided by the admitted link (`officialLink.officialEventKey`), never by comparing
 * timestamps: several indicators share one release minute, and matching on time would invent pairs
 * the reader never asked for.
 */
export type CalendarEventLinkedMarket =
  | { state: 'value'; consensus: MarketCalendarEvent['consensus'] }
  | { state: 'none' }
  /** The market read itself failed — that is "could not read", not "there is no expectation". */
  | { state: 'failed' }

export type CalendarEventDrawerDetail =
  | { state: 'loading' }
  | { state: 'available'; event: EconomicCalendarEventView; linkedMarket: CalendarEventLinkedMarket }
  /** A provider release, with the route's own status for the kind it belongs to. */
  | { state: 'provider'; event: MarketCalendarEvent; source?: MarketCalendarSource; optionsExpiry?: readonly MarketCalendarOptionsExpiry[] }
  | { state: 'unavailable'; failureCode: string }

export type CalendarEventRefreshOperation = 'bls' | 'fomc'
export type CalendarEventRefreshFeedback = 'updated' | 'unchanged' | 'unavailable'
export type CalendarEventRefreshState = {
  eventKey: string
  operation: CalendarEventRefreshOperation
  pending: boolean
  feedback?: CalendarEventRefreshFeedback
}

/** 抽屉壳只用到的那几个读/刷新方法（IPC client 的实现留在产品挂载处）。 */
export type SelectedCalendarEventDrawerClient = Readonly<{
  getEventDetail: (input: { eventKey: string; asOf: string }) => Promise<
    | Readonly<{ state: 'available'; asOf: string; event: MacroEconomicCalendarEventView }>
    | Readonly<{ state: 'unavailable'; failureCode: string }>>
  refreshBlsEmploymentRelease: (input: { eventKey: string; confirmed: true }) => Promise<
    Readonly<{ state: CalendarEventRefreshFeedback }>>
  refreshFedFomcDecision: (input: { eventKey: string; confirmed: true }) => Promise<
    Readonly<{ state: CalendarEventRefreshFeedback }>>
}>

/** 正文由产品按这些数据渲染（抽屉壳不 import 任何产品正文组件）。 */
export type SelectedCalendarEventDrawerBody = Readonly<{
  detail: CalendarEventDrawerDetail
  refreshState?: CalendarEventRefreshState
  refresh: (operation: CalendarEventRefreshOperation, eventKey: string) => Promise<void>
  onRetry: () => void
  onReleaseTimeChanged: () => Promise<void>
  onValueChanged: () => Promise<void>
  onClose: () => void
}>

/**
 * The calendar event's detail, opened from the market dashboard: the **shell only**.
 *
 * It owns the mount-scoped read, refresh and stale-while-revalidate state, in a portal layer; what
 * the reader sees inside is the product's own CalendarInspector + detail bodies, supplied through
 * `children` (the slot keeps the 26 page/detail components in the product).
 *
 * The read is scoped by an instant frozen when the drawer mounts, which is what makes the detail
 * the reader sees the detail that existed when they asked for it. The page keys this element by the
 * event, so opening another event mounts a fresh read rather than repainting the previous one.
 */
export function SelectedCalendarEventDrawer({ client, selection, now, onClose, readMarketMonth, children }: {
  client: SelectedCalendarEventDrawerClient
  selection: CalendarEventDrawerSelection
  now: () => Date
  onClose: () => void
  /**
   * The 0xRouter month, injected by the page: the events **and** the route's per-source status. Asked
   * only when the official route does not hold the event — the chart's lines include the provider's
   * releases, and one of those has no official row to open.
   */
  readMarketMonth?: (month: string, asOf: string) => Promise<Readonly<{
    events: readonly MarketCalendarEvent[]; sources: readonly MarketCalendarSource[];
    optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  }> | null>
  children: (body: SelectedCalendarEventDrawerBody) => ReactNode
}): ReactElement {
  const [asOf, setAsOf] = useState(() => now().toISOString())
  const [detail, setDetail] = useState<CalendarEventDrawerDetail>({ state: 'loading' })
  const [reload, setReload] = useState(0)
  const [refreshState, setRefreshState] = useState<CalendarEventRefreshState>()
  const mounted = useRef(true)
  /** One market read per opened event, reused when the same event re-reads after a refresh. */
  const linkedMarketCache = useRef(new Map<string, CalendarEventLinkedMarket>())
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    let active = true
    /**
     * 重读同一条事件时**不把正文换成等待态**：已有内容就留着，新值到了再换（stale-while-revalidate）。
     * 否则每存一次值，正文整块卸载一次——画面闪一下，键盘读者的焦点也会跟着掉回文档开头。
     */
    setDetail(current => {
      if (current.state !== 'available' && current.state !== 'provider') return { state: 'loading' }
      return current.event.eventKey === selection.eventKey ? current : { state: 'loading' }
    })
    const unavailable = (failureCode: string): void => {
      if (active) setDetail({ state: 'unavailable', failureCode })
    }
    void Promise.resolve(client.getEventDetail({ eventKey: selection.eventKey, asOf })).then(async (result) => {
      if (!active) return
      if (result.state === 'available' && result.asOf === asOf) {
        // The month comes from the event itself: the projection is what names the event the way the
        // calendar page names it, and an event is only in its own month.
        const events = createEconomicCalendarProjection({ month: result.event.scheduledDate.slice(0, 7), asOf, events: [result.event] }).events
        const event = events.find(candidate => candidate.eventKey === selection.eventKey)
        if (event) {
          const cached = linkedMarketCache.current.get(selection.eventKey)
          if (cached !== undefined) { setDetail({ state: 'available', event, linkedMarket: cached }); return }
          // One query for the whole drawer, not one per event: the market month is read once and the
          // pair is found inside it. Reading it again on every row is the N+1 this avoids.
          let linkedMarket: CalendarEventLinkedMarket = { state: 'none' }
          if (readMarketMonth) {
            try {
              const month = await readMarketMonth(selection.month, asOf)
              const paired = month?.events.find(candidate => candidate.officialLink?.officialEventKey === event.eventKey)
              linkedMarket = paired ? { state: 'value', consensus: paired.consensus } : { state: 'none' }
            } catch { linkedMarket = { state: 'failed' } }
          }
          linkedMarketCache.current.set(selection.eventKey, linkedMarket)
          if (active) setDetail({ state: 'available', event, linkedMarket })
          return
        }
      }
      const failureCode = result.state === 'unavailable' ? result.failureCode : 'calendar-query-unavailable'
      // Not an official row: the provider may be the route that carried it.
      const market = await readMarketMonth?.(selection.month, asOf).catch(() => null) ?? null
      const provider = market?.events.find(event => event.eventKey === selection.eventKey)
      const source = provider ? market?.sources.find(candidate => candidate.eventType === provider.eventType) : undefined
      if (active) setDetail(provider
        ? { state: 'provider', event: provider, ...(source ? { source } : {}),
          ...(market?.optionsExpiry === undefined ? {} : { optionsExpiry: market.optionsExpiry }) }
        : { state: 'unavailable', failureCode })
    }).catch(() => { unavailable('calendar-query-unavailable') })
    return () => { active = false }
  }, [asOf, client, readMarketMonth, reload, selection.eventKey, selection.month])

  /** A refresh that brought new values re-reads the detail from the instant it happened at. */
  const refresh = async (operation: CalendarEventRefreshOperation, eventKey: string): Promise<void> => {
    if (refreshState?.pending) return
    setRefreshState({ eventKey, operation, pending: true })
    const result = operation === 'bls'
      ? await client.refreshBlsEmploymentRelease({ eventKey, confirmed: true })
      : await client.refreshFedFomcDecision({ eventKey, confirmed: true })
    if (!mounted.current) return
    setRefreshState({ eventKey, operation, pending: false, feedback: result.state })
    if (result.state === 'updated') setAsOf(now().toISOString())
  }

  const body: SelectedCalendarEventDrawerBody = {
    detail,
    ...(refreshState === undefined ? {} : { refreshState }),
    refresh,
    onRetry: () => { setReload(value => value + 1) },
    onReleaseTimeChanged: async () => { setReload(value => value + 1) },
    onValueChanged: async () => { setAsOf(now().toISOString()); setReload(value => value + 1) },
    onClose
  }

  return <EventDetailLayer>{children(body)}</EventDetailLayer>
}
