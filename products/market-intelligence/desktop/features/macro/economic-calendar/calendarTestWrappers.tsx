/**
 * 测试专用：按测试使用的产品文案/客户端给能力组件套上 Provider。
 *
 * 产品 `desktop/features/macro/economic-calendar/` 下的转发壳已删，测试改为直接使用能力包组件；
 * 组件依赖的 `CalendarTextProvider`（产品文案解析）与 `CalendarClientsProvider`（IPC 客户端）
 * 由测试挂载时注入。生产代码在自己的挂载位注入，不 import 本文件。
 */
import type { ReactElement } from 'react'

import {
  CalendarClientsProvider,
  CalendarDayDetailLayers as CapabilityCalendarDayDetailLayers,
  CalendarDayEventList as CapabilityCalendarDayEventList,
  CalendarEventRow as CapabilityCalendarEventRow,
  CalendarInspector as CapabilityCalendarInspector,
  CalendarReleaseTimeRow as CapabilityCalendarReleaseTimeRow,
  CalendarTextProvider,
  DivisionBackfillAction as CapabilityDivisionBackfillAction,
  EconomicCalendarEventDetail as CapabilityEconomicCalendarEventDetail,
  EventValueRevisions as CapabilityEventValueRevisions,
  createCalendarCardDataRuntime,
  MarketCalendarInspector as CapabilityMarketCalendarInspector,
  MarketCalendarSourceStatus as CapabilityMarketCalendarSourceStatus,
  MarketValueRows as CapabilityMarketValueRows,
  macroEconomicCalendarClient,
  marketCalendarClient,
  renderSelectedCalendarEventBody as CapabilityRenderSelectedCalendarEventBody,
  useCalendarBackfill as useCapabilityCalendarBackfill,
  useCalendarBackfillDay as useCapabilityCalendarBackfillDay,
  useCalendarDayBackfillEntry as useCapabilityCalendarDayBackfillEntry,
  useEventSourceWrites as useCapabilityEventSourceWrites,
  useMarketCalendar as useCapabilityMarketCalendar,
  type CalendarReleaseTimeClientPort,
  type CalendarReleaseTimeValue
} from '@capabilities/event-watch/ui'
import { intelligenceSourcesClient } from '@capabilities/data-sources/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export {
  CalendarDetailPanelPolicy, CalendarEventInterpretation, EconomicCalendarEventDetailState,
  canEditReleaseTime, releaseTimeText, sourceLabel, valueInputError, calendarSourceStatusFragments,
  calendarBackfillEventKeyOf, missingConsensus, calendarBackfillPoll, marketCalendarReadPolicy,
  CalendarSourceStatusInfo as CapabilityCalendarSourceStatusInfo
} from '@capabilities/event-watch/ui'
export type {
  CalendarBackfillController, CalendarBackfillDayGap, CalendarBackfillDayState, CalendarBackfillItemView,
  CalendarInterpretationClient, CalendarReleaseTimeValue, CalendarSourceStatusFragments, MarketValueWriteClient
} from '@capabilities/event-watch/ui'

export function CalendarDayEventList(props: Parameters<typeof CapabilityCalendarDayEventList>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarDayEventList {...props} /></CalendarTextProvider>
}

export function CalendarDayDetailLayers(props: Parameters<typeof CapabilityCalendarDayDetailLayers>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarDayDetailLayers {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}

function SelectedCalendarEventBodyShell({ input }: {
  input: Parameters<typeof CapabilityRenderSelectedCalendarEventBody>[0]
}): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}>{CapabilityRenderSelectedCalendarEventBody(input)}</CalendarTextProvider>
  </CalendarClientsProvider>
}

export function renderSelectedCalendarEventBody(
  input: Parameters<typeof CapabilityRenderSelectedCalendarEventBody>[0]
): ReactElement {
  return <SelectedCalendarEventBodyShell input={input} />
}

export const calendarCardDataRuntime = createCalendarCardDataRuntime({
  official: macroEconomicCalendarClient,
  market: marketCalendarClient,
  readPanelView: () => intelligenceSourcesClient.getPanelView('economic-calendar')
})

export function CalendarEventRow(props: Parameters<typeof CapabilityCalendarEventRow>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarEventRow {...props} /></CalendarTextProvider>
}

export function CalendarInspector(props: Parameters<typeof CapabilityCalendarInspector>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarInspector {...props} /></CalendarTextProvider>
}

export function CalendarReleaseTimeRow(props: Omit<Parameters<typeof CapabilityCalendarReleaseTimeRow>[0], 'client'> & {
  client: CalendarReleaseTimeClientPort
}): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarReleaseTimeRow {...props} /></CalendarTextProvider>
}

export function DivisionBackfillAction(props: Parameters<typeof CapabilityDivisionBackfillAction>[0]): ReactElement {
  return <CapabilityDivisionBackfillAction {...props} client={props.client ?? macroEconomicCalendarClient} />
}

export function EconomicCalendarEventDetail(props: Parameters<typeof CapabilityEconomicCalendarEventDetail>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityEconomicCalendarEventDetail {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}

export function EventValueRevisions(props: Parameters<typeof CapabilityEventValueRevisions>[0]): ReactElement {
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CapabilityEventValueRevisions {...props} />
  </CalendarClientsProvider>
}

export function MarketCalendarInspector(props: Parameters<typeof CapabilityMarketCalendarInspector>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityMarketCalendarInspector {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}

export function MarketCalendarSourceStatus(props: Parameters<typeof CapabilityMarketCalendarSourceStatus>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityMarketCalendarSourceStatus {...props} /></CalendarTextProvider>
}

export function MarketValueRows(props: Parameters<typeof CapabilityMarketValueRows>[0]): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityMarketValueRows {...props} /></CalendarTextProvider>
}

export function useCalendarBackfill(
  input: Parameters<typeof useCapabilityCalendarBackfill>[0]
): ReturnType<typeof useCapabilityCalendarBackfill> {
  return useCapabilityCalendarBackfill({ ...input, client: input.client ?? macroEconomicCalendarClient })
}

export function useCalendarBackfillDay(
  date: string,
  client: Parameters<typeof useCapabilityCalendarBackfillDay>[1] = macroEconomicCalendarClient
): ReturnType<typeof useCapabilityCalendarBackfillDay> {
  return useCapabilityCalendarBackfillDay(date, client)
}

export function useCalendarDayBackfillEntry(
  input: Parameters<typeof useCapabilityCalendarDayBackfillEntry>[0]
): ReturnType<typeof useCapabilityCalendarDayBackfillEntry> {
  return useCapabilityCalendarDayBackfillEntry({ ...input, client: input.client ?? macroEconomicCalendarClient })
}

export function useEventSourceWrites(
  input: Parameters<typeof useCapabilityEventSourceWrites>[0]
): ReturnType<typeof useCapabilityEventSourceWrites> {
  return useCapabilityEventSourceWrites(input, marketCalendarClient)
}

export function useMarketCalendar(
  input: Parameters<typeof useCapabilityMarketCalendar>[0]
): ReturnType<typeof useCapabilityMarketCalendar> {
  return useCapabilityMarketCalendar({ ...input, client: input.client ?? marketCalendarClient })
}
