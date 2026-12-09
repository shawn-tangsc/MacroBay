import { useEffect, useRef, useState, type ReactElement } from 'react'

import type { MarketCalendarEvent, MarketCalendarSource } from '../../../contracts/macro/marketCalendarQueryContracts'
import type { MacroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import {
  CalendarInspector,
  EconomicCalendarEventDetail,
  EconomicCalendarEventDetailState,
  MarketCalendarInspector,
  createEconomicCalendarProjection,
  type EconomicCalendarEventView,
  type EconomicCalendarRefreshOperation,
  type EconomicCalendarRefreshState,
  type EconomicCalendarText
} from '../../features/macro/economic-calendar'
import { EventDetailLayer } from './EventDetailLayer'
import type { SelectedCalendarEvent } from './selectedCalendarEvent'

/**
 * What the drawer learned about the market observation that carries this official event.
 *
 * The pair is decided by the admitted link (`officialLink.officialEventKey`), never by comparing
 * timestamps: several indicators share one release minute, and matching on time would invent pairs
 * the reader never asked for.
 */
type LinkedMarket =
  | { state: 'value'; consensus: MarketCalendarEvent['consensus'] }
  | { state: 'none' }
  /** The market read itself failed — that is "could not read", not "there is no expectation". */
  | { state: 'failed' }

type DetailState =
  | { state: 'loading' }
  | { state: 'available'; event: EconomicCalendarEventView; linkedMarket: LinkedMarket }
  /** A provider release, with the route's own status for the kind it belongs to. */
  | { state: 'provider'; event: MarketCalendarEvent; source?: MarketCalendarSource }
  | { state: 'unavailable'; failureCode: keyof EconomicCalendarText['failures'] }

/**
 * The calendar event's detail, opened from the market dashboard.
 *
 * It reuses the calendar's own detail surfaces rather than drawing second ones: the same drawer shell
 * (modal with a mask, at the window's left edge, closable from the header corner), the same
 * official body — importance, category, period, source, release time, actual/previous, lifecycle and
 * caveats — and, for a release the official route does not hold, the same provider body the calendar's
 * day list uses. A second body would be a second answer to "what did this event say", and the two
 * would drift.
 *
 * The provider body is handed the route's own source status, exactly as the calendar page hands it
 * over: without it the status line can only say 「本次尚未刷新」 and the reader cannot see how the last
 * refresh went, nor be told when the live source has moved past the observation they picked.
 *
 * The read is scoped by an instant frozen when the drawer mounts, which is what makes the detail
 * the reader sees the detail that existed when they asked for it. The page keys this element by the
 * event, so opening another event mounts a fresh read rather than repainting the previous one.
 */
export function SelectedCalendarEventDrawer({ client, selection, now, text, onClose, readMarketMonth }: {
  client: MacroEconomicCalendarClient
  selection: SelectedCalendarEvent
  now: () => Date
  text: EconomicCalendarText
  onClose: () => void
  /**
   * The 0xRouter month, injected by the page: the events **and** the route's per-source status. Asked
   * only when the official route does not hold the event — the chart's lines include the provider's
   * releases, and one of those has no official row to open.
   */
  readMarketMonth?: (month: string, asOf: string) => Promise<Readonly<{ events: readonly MarketCalendarEvent[]; sources: readonly MarketCalendarSource[] }> | null>
}): ReactElement {
  const [asOf, setAsOf] = useState(() => now().toISOString())
  const [detail, setDetail] = useState<DetailState>({ state: 'loading' })
  const [reload, setReload] = useState(0)
  const [refreshState, setRefreshState] = useState<EconomicCalendarRefreshState>()
  const mounted = useRef(true)
  /** One market read per opened event, reused when the same event re-reads after a refresh. */
  const linkedMarketCache = useRef(new Map<string, LinkedMarket>())
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    let active = true
    /**
     * 重读同一条事件时**不把正文换成等待态**：已有内容就留着，新值到了再换（stale-while-revalidate）。
     * 否则每存一次值，正文整块卸载一次——画面闪一下，键盘读者的焦点也会跟着掉回文档开头。
     * 还没有内容（第一次打开）或**换了一条事件**时才显示等待：后者靠调用点按事件重挂也能做到，
     * 但这条判据放在组件自己身上——不然哪天多了个调用点、或有人把 `key` 去掉，就会标题换成新事件、
     * 正文还停在上一条，而那一行的铅笔写的还是上一条事件的身份（那不是闪一下，是写错对象）。
     */
    setDetail(current => {
      if (current.state !== 'available' && current.state !== 'provider') return { state: 'loading' }
      return current.event.eventKey === selection.eventKey ? current : { state: 'loading' }
    })
    const unavailable = (failureCode: keyof EconomicCalendarText['failures']): void => {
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
          let linkedMarket: LinkedMarket = { state: 'none' }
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
      if (active) setDetail(provider ? { state: 'provider', event: provider, ...(source ? { source } : {}) } : { state: 'unavailable', failureCode })
    }).catch(() => { unavailable('calendar-query-unavailable') })
    return () => { active = false }
  }, [asOf, client, readMarketMonth, reload, selection.eventKey, selection.month])

  /** A refresh that brought new values re-reads the detail from the instant it happened at. */
  const refresh = async (operation: EconomicCalendarRefreshOperation, eventKey: string): Promise<void> => {
    if (refreshState?.pending) return
    setRefreshState({ eventKey, operation, pending: true })
    const result = operation === 'bls'
      ? await client.refreshBlsEmploymentRelease({ eventKey, confirmed: true })
      : await client.refreshFedFomcDecision({ eventKey, confirmed: true })
    if (!mounted.current) return
    setRefreshState({ eventKey, operation, pending: false, feedback: result.state })
    if (result.state === 'updated') setAsOf(now().toISOString())
  }

  // The inspector owns its title now (one platform key), and announces which row the panel is showing:
  // `contentId` is the identity, `when` is the value that tells two same-named events apart.
  // **同一个承载层**：这条入口原来直接渲染在调用方的子树里，被带 `transform` 的抽屉祖先困住，
  // 于是「同样的详情，从这里打开在弹框下面、从右列打开在弹框上面」。
  return <EventDetailLayer><CalendarInspector open contentId={selection.eventKey} when={selection.label} onClose={onClose}>
    {detail.state === 'loading' ? <EconomicCalendarEventDetailState state="loading" text={text.status.loading} /> : null}
    {detail.state === 'available' ? <EconomicCalendarEventDetail
      event={detail.event}
      // An observation that carries no expectation is "no expectation"; only a failed read is
      // "could not read it". Passing `null` for the empty field would claim a read we never failed.
      linkedConsensus={detail.linkedMarket.state === 'value' ? detail.linkedMarket.consensus ?? undefined : detail.linkedMarket.state === 'failed' ? null : undefined}
      linkedConsensusFailure={detail.linkedMarket.state === 'failed'}
      // 解读与固定说明是两块：读/生成都由详情自己发起，页面只递客户端。
      interpretationClient={client}
      now={now}
      onRefresh={refresh}
      // The reader's own release time is a fact about the event, so the detail is read again; the
      // instant the read is scoped by does not move, because nothing was released by editing it.
      onReleaseTimeChanged={async () => { setReload(value => value + 1) }}
      releaseTimeClient={client}
      refreshState={refreshState}
      text={text}
    /> : null}
    {detail.state === 'provider' ? <>
      {/* The calendar page puts this above the body for the same reason: when the live source has
          moved past the observation the reader picked, the values and the time belong to that
          observation, and saying so is what stops the newer source's age being attached to it. */}
      {detail.source === undefined || detail.source.sourceObservedAt !== detail.event.sourceObservedAt
        ? <p className="mi-economic-calendar__comparison-rule" data-source-advanced>{text.market.sourceAdvanced}</p>
        : null}
      {/* 存完就按新的瞬间重读：覆盖生效后这条事件的生效值与来源标记都变了，而且别处打开同一条
          也要看到同一个数（只改本地状态的话，关掉再打开会回到旧值）。 */}
      <MarketCalendarInspector event={detail.event} source={detail.source} text={text} valueClient={client}
        onValueChanged={() => { setAsOf(now().toISOString()); setReload(value => value + 1) }}
        // 发布时刻的写入口（用户 2026-12-10）：日期型的会期行只在这一块正文里，官方正文那条路
        // 找不到它。存完只重读、不挪快照——改的是排期，不是「刚发布了什么」。
        releaseTimeClient={client} onReleaseTimeChanged={() => { setReload(value => value + 1) }} />
    </> : null}
    {detail.state === 'unavailable' && detail.failureCode === 'event-not-found'
      // The event is gone from the calendar, not unreadable: asking again cannot find it, so the
      // reader gets the sentence and no retry. It moves to `empty · target-missing` once that code
      // lands; until then it stays a line rather than borrowing a state that promises a way out.
      ? <p className="mi-economic-calendar__comparison-rule">{text.failures[detail.failureCode]}</p>
      : null}
    {detail.state === 'unavailable' && detail.failureCode !== 'event-not-found'
      ? <EconomicCalendarEventDetailState state="error" text={text.failures[detail.failureCode]}
          onRetry={() => setReload(value => value + 1)} />
      : null}
  </CalendarInspector></EventDetailLayer>
}
