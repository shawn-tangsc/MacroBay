/** 产品挂载壳（2026-12-20）：运行时组合已搬进 `capabilities/event-watch/ui/calendar-page/`，这里只注入产品客户端。 */
import { createCalendarCardDataRuntime } from '@capabilities/event-watch/ui'
import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'

export const calendarCardDataRuntime = createCalendarCardDataRuntime({
  official: macroEconomicCalendarClient,
  market: marketCalendarClient,
  readPanelView: () => intelligenceSourcesClient.getPanelView('economic-calendar')
})
