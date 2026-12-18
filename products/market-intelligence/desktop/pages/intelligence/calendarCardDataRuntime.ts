import type { CalendarCardDataRuntime } from '@capabilities/event-watch/ui'

import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'
import { withQueryDeadline } from '@platform/ui/async/queryDeadline'

/**
 * 日历卡的读口运行时：IPC client、来源配置投影与 deadline 包装都留在产品，挂载时注入能力包的
 * `useCalendarCardData`。能力包不持有 client，也不出现 productId。
 */
async function readEnabledCalendarSources(): Promise<Readonly<{
  all: readonly string[]; on: readonly string[]; known: boolean
}>> {
  try {
    const view = await intelligenceSourcesClient.getPanelView('economic-calendar')
    if (view === undefined) return { all: [], on: [], known: false }
    const sources = view.providers.flatMap(provider => provider.sources)
    return {
      all: sources.map(source => source.sourceId),
      on: sources.filter(source => source.enabled).map(source => source.sourceId),
      known: true
    }
  } catch { return { all: [], on: [], known: false } }
}

export const calendarCardDataRuntime: CalendarCardDataRuntime = {
  official: macroEconomicCalendarClient,
  market: marketCalendarClient,
  readEnabledSources: readEnabledCalendarSources,
  withDeadline: withQueryDeadline
}
