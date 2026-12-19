import { withQueryDeadline } from '@platform/ui/async/queryDeadline'
import type { CalendarCardDataRuntime } from '../calendar/useCalendarCardData'
import type { CalendarSourcesPanelView } from '../economic-calendar/calendarClientPorts'

/**
 * 日历卡的读口运行时：能力包只组合注入进来的官方/市源读口、来源面板投影与 deadline 包装。
 * 真实 IPC 客户端与 `productId` 绑定仍留在产品挂载处。
 */
export function createCalendarCardDataRuntime(input: Readonly<{
  official: CalendarCardDataRuntime['official']
  market: CalendarCardDataRuntime['market']
  readPanelView: () => Promise<CalendarSourcesPanelView | undefined>
}>): CalendarCardDataRuntime {
  async function readEnabledCalendarSources(): Promise<Readonly<{
    all: readonly string[]; on: readonly string[]; known: boolean
  }>> {
    try {
      const view = await input.readPanelView()
      if (view === undefined) return { all: [], on: [], known: false }
      const sources = view.providers.flatMap(provider => provider.sources)
      return {
        all: sources.map(source => source.sourceId),
        on: sources.filter(source => source.enabled).map(source => source.sourceId),
        known: true
      }
    } catch { return { all: [], on: [], known: false } }
  }

  return {
    official: input.official,
    market: input.market,
    readEnabledSources: readEnabledCalendarSources,
    withDeadline: withQueryDeadline
  }
}
