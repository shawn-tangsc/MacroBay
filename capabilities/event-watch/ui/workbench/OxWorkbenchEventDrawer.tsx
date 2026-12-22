import { useCallback, type ReactElement } from 'react'

import type { MarketCalendarEvent } from '@capabilities/event-watch/browser'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { CalendarTextProvider } from '../calendar/CalendarTextContext'
import { CalendarInspector } from '../economic-calendar/CalendarInspector'
import { CalendarClientsProvider } from '../economic-calendar/CalendarClientsContext'
import type { EconomicCalendarText } from '../economic-calendar/economicCalendarText'
import calendarPortalText from '../economic-calendar/calendarPortalText.json'
import { MarketCalendarInspector } from '../economic-calendar/MarketCalendarEvents'
import { macroEconomicCalendarClient } from '../read/macroEconomicCalendarClient'
import { marketCalendarClient } from '../read/marketCalendarClient'

import './oxWorkbenchDrawer.css'

/**
 * 工作台里点事件打开的详情：**直接复用产品现有事件抽屉**（CalendarInspector + MarketCalendarInspector）。
 * 遮罩 / 左侧 / large 640 / 标题 / 关闭 / Esc / 焦点锁都在 CalendarInspector 与平台 Drawer 里；
 * 这里只提供样例事件与文案上下文，不另写一份抽屉逻辑。
 */
const sampleEvent: MarketCalendarEvent = Object.freeze({
  eventKey: 'ox-workbench-sample-fed-rate',
  title: '联邦基金基准利率',
  countryCode: 'US',
  countryName: '美国',
  eventNameKey: 'US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE',
  eventType: 'economic-indicator',
  importance: 'high',
  scheduledAt: '2026-12-09T19:00:00.000Z',
  consensus: { displayValue: '4.00% - 4.25%' },
  providerPrevious: { displayValue: '3.75% - 4.00%' },
  providerActual: { displayValue: '4.00% - 4.25%' },
  source: 'macro-calendar-narwhal-economic-data',
  sourceObservedAt: '2026-12-22T16:41:43.000Z',
  coverage: 'observed-unverified',
  releaseStatus: 'published',
  timePrecision: 'minute',
  periodKey: '2026-12',
  firstScheduledDate: '2026-12-10'
})

const PORTAL_PREFIX = 'pages.intelligence.portal.calendar.'

function resolvePortalKey(language: string, key: string, table: EconomicCalendarText): string {
  const path = key.startsWith(PORTAL_PREFIX) ? key.slice(PORTAL_PREFIX.length) : key
  let node: unknown = table
  for (const part of path.split('.')) {
    if (node === null || typeof node !== 'object') return key
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : key
}

export function OxWorkbenchEventDrawer(props: Readonly<{
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null
}>): ReactElement {
  const language = useShellLanguage()
  const table = (language === 'en-US' ? calendarPortalText['en-US'] : calendarPortalText['zh-CN']) as unknown as EconomicCalendarText
  const resolve = useCallback((key: string): string => resolvePortalKey(language, key, table), [language, table])
  return (
    <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
      <CalendarTextProvider resolveText={resolve}>
        <CalendarInspector
          open
          contentId={sampleEvent.eventKey}
          when={sampleEvent.title}
          onClose={props.onClose}
          {...(props.returnFocusTo === undefined ? {} : { returnFocusTo: () => props.returnFocusTo?.() ?? null })}
        >
          <MarketCalendarInspector event={sampleEvent} text={table} />
        </CalendarInspector>
      </CalendarTextProvider>
    </CalendarClientsProvider>
  )
}
