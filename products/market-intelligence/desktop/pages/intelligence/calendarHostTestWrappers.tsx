/**
 * 测试专用（产品 host 装配）：页面级日历用例给能力组件注入**产品的文案解析器**与**产品侧来源面板读口**。
 *
 * 能力 UI 自己的用例已迁回 `capabilities/event-watch/ui/`（用能力随包的文案表与客户端）；这里只留
 * 产品页面测试（`pages/intelligence/*`）需要的 host 装配：`useProductTextKey` 与
 * `intelligenceSourcesClient.getPanelView('economic-calendar')`。生产代码在自己的挂载位注入，不 import 本文件。
 */
import type { ReactElement } from 'react'

import {
  CalendarClientsProvider,
  CalendarDayDetailLayers as CapabilityCalendarDayDetailLayers,
  CalendarEventRow as CapabilityCalendarEventRow,
  CalendarTextProvider,
  createCalendarCardDataRuntime,
  macroEconomicCalendarClient,
  marketCalendarClient,
  renderSelectedCalendarEventBody as CapabilityRenderSelectedCalendarEventBody
} from '@capabilities/event-watch/ui'
import { intelligenceSourcesClient } from '@capabilities/data-sources/ui'
import { useProductTextKey } from '../../shared/i18n/productTextKey'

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
