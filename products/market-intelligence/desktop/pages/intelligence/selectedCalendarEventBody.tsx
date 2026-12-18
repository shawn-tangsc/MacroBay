import type { ReactElement } from 'react'

import type { SelectedCalendarEventDrawerBody } from '@capabilities/event-watch/ui'
import { CalendarInspector } from '../../features/macro/economic-calendar/CalendarInspector'
import {
  EconomicCalendarEventDetail, EconomicCalendarEventDetailState
} from '../../features/macro/economic-calendar/EconomicCalendarEventDetail'
import { MarketCalendarInspector } from '../../features/macro/economic-calendar/MarketCalendarEvents'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import type { MacroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import type { SelectedCalendarEvent } from './selectedCalendarEvent'

/**
 * 选中事件的抽屉正文：产品把 `CalendarInspector` 与两块详情体作为 slot 交给能力包的抽屉壳。
 * 壳只负责读、刷新与状态，正文与文案仍归产品（整页与 26 个详情组件留产品）。
 */
export function renderSelectedCalendarEventBody(input: Readonly<{
  body: SelectedCalendarEventDrawerBody
  selection: SelectedCalendarEvent
  now: () => Date
  client: MacroEconomicCalendarClient
  text: EconomicCalendarText
  onClose: () => void
}>): ReactElement {
  const { body, selection, now, client, text, onClose } = input
  const detail = body.detail
  return <CalendarInspector open contentId={selection.eventKey} when={selection.label} onClose={onClose}>
    {detail.state === 'loading' ? <EconomicCalendarEventDetailState state="loading" text={text.status.loading} /> : null}
    {detail.state === 'available' ? <EconomicCalendarEventDetail
      event={detail.event}
      linkedConsensus={detail.linkedMarket.state === 'value' ? detail.linkedMarket.consensus ?? undefined : detail.linkedMarket.state === 'failed' ? null : undefined}
      linkedConsensusFailure={detail.linkedMarket.state === 'failed'}
      interpretationClient={client}
      now={now}
      onRefresh={body.refresh}
      onReleaseTimeChanged={body.onReleaseTimeChanged}
      releaseTimeClient={client}
      refreshState={body.refreshState}
      text={text}
    /> : null}
    {detail.state === 'provider' ? <>
      {detail.source === undefined || detail.source.sourceObservedAt !== detail.event.sourceObservedAt
        ? <p className="mi-economic-calendar__comparison-rule" data-source-advanced>{text.market.sourceAdvanced}</p>
        : null}
      <MarketCalendarInspector event={detail.event} source={detail.source} text={text} valueClient={client}
        onValueChanged={body.onValueChanged}
        releaseTimeClient={client} onReleaseTimeChanged={body.onReleaseTimeChanged} />
    </> : null}
    {detail.state === 'unavailable' && detail.failureCode === 'event-not-found'
      ? <p className="mi-economic-calendar__comparison-rule">{text.failures['event-not-found']}</p>
      : null}
    {detail.state === 'unavailable' && detail.failureCode !== 'event-not-found'
      ? <EconomicCalendarEventDetailState state="error"
          text={text.failures[detail.failureCode as keyof EconomicCalendarText['failures']]}
          onRetry={body.onRetry} />
      : null}
  </CalendarInspector>
}
