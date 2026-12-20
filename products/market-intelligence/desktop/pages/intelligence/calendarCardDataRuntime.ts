/** 产品挂载壳（2026-12-20）：运行时组合已搬进 `capabilities/event-watch/ui/calendar-page/`，这里只注入产品客户端。 */
import { createCalendarCardDataRuntime } from '@capabilities/event-watch/ui'
import { intelligenceSourcesClient } from '@capabilities/data-sources/ui'
import { macroEconomicCalendarClient } from '@capabilities/event-watch/ui'
import { marketCalendarClient } from '@capabilities/event-watch/ui'

export const calendarCardDataRuntime = createCalendarCardDataRuntime({
  official: macroEconomicCalendarClient,
  market: marketCalendarClient,
  readPanelView: () => intelligenceSourcesClient.getPanelView('economic-calendar')
})
