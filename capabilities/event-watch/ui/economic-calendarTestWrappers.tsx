/**
 * 测试专用：给能力日历组件套上能力包自己的文案 Provider 与客户端 Provider。
 *
 * 用例直接用能力包内的组件与 `calendarPortalText.json`（切前产品文案表日历切片的随包副本）解析
 * 文案键，不再绕回产品文案表或 `@capabilities/event-watch/ui` 公开入口（包内文件不许绕自己的 ui 入口，
 * 见 `entry.test.ts`）。生产代码在自己的挂载位注入，不 import 本文件。
 */
import { useMemo, type ReactElement } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { CalendarTextProvider } from './calendar/CalendarTextContext'
import calendarPortalText from './economic-calendar/calendarPortalText.json'
import { CalendarDayEventList as CapabilityCalendarDayEventList } from './economic-calendar/CalendarDayEventList'
import { useCalendarDayBackfillEntry as useCapabilityCalendarDayBackfillEntry } from './economic-calendar/CalendarDayBackfillEntry'
import { CalendarClientsProvider } from './economic-calendar/CalendarClientsContext'
import { CalendarEventRow as CapabilityCalendarEventRow } from './economic-calendar/CalendarEventRow'
import { CalendarInspector as CapabilityCalendarInspector } from './economic-calendar/CalendarInspector'
import { CalendarReleaseTimeRow as CapabilityCalendarReleaseTimeRow } from './economic-calendar/CalendarReleaseTimeRow'
import type { CalendarReleaseTimeClientPort } from './economic-calendar/calendarClientPorts'
import { DivisionBackfillAction as CapabilityDivisionBackfillAction } from './economic-calendar/DivisionBackfillAction'
import { EconomicCalendarEventDetail as CapabilityEconomicCalendarEventDetail } from './economic-calendar/EconomicCalendarEventDetail'
import { EventValueRevisions as CapabilityEventValueRevisions } from './economic-calendar/EventValueRevisions'
import { MarketCalendarInspector as CapabilityMarketCalendarInspector } from './economic-calendar/MarketCalendarEvents'
import { MarketCalendarSourceStatus as CapabilityMarketCalendarSourceStatus } from './economic-calendar/MarketCalendarSourceStatus'
import { MarketValueRows as CapabilityMarketValueRows } from './economic-calendar/MarketValueRows'
import { useMarketCalendar as useCapabilityMarketCalendar } from './economic-calendar/useMarketCalendar'
import { macroEconomicCalendarClient } from './read/macroEconomicCalendarClient'
import { marketCalendarClient } from './read/marketCalendarClient'

export { canEditReleaseTime } from './economic-calendar/CalendarReleaseTimeRow'
export { valueInputError } from './economic-calendar/MarketValueRows'
export { calendarSourceStatusFragments } from './economic-calendar/MarketCalendarSourceStatus'

const TEXT_PREFIX = 'pages.intelligence.portal.calendar'
type TextLanguage = 'zh-CN' | 'en-US'

function flattenText(value: unknown, path: string, out: Map<string, string>): void {
  if (typeof value === 'string') {
    out.set(path, value)
    return
  }
  if (value === null || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) flattenText(child, `${path}.${key}`, out)
}

const textTables: Readonly<Record<TextLanguage, ReadonlyMap<string, string>>> = Object.freeze({
  'zh-CN': (() => {
    const table = new Map<string, string>()
    flattenText(calendarPortalText['zh-CN'], TEXT_PREFIX, table)
    return table
  })(),
  'en-US': (() => {
    const table = new Map<string, string>()
    flattenText(calendarPortalText['en-US'], TEXT_PREFIX, table)
    return table
  })()
})

function formatTemplate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

function useCalendarTestTextKey(): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  const language = useShellLanguage()
  return useMemo(() => {
    const table = textTables[(language as TextLanguage) in textTables ? (language as TextLanguage) : 'zh-CN']
    return (key: string, params?: Readonly<Record<string, string | number>>) => {
      const template = table.get(key)
      return template === undefined || template === '' ? '' : formatTemplate(template, params)
    }
  }, [language])
}

export function CalendarDayEventList(props: Parameters<typeof CapabilityCalendarDayEventList>[0]): ReactElement {
  const resolveText = useCalendarTestTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarDayEventList {...props} /></CalendarTextProvider>
}

export function CalendarEventRow(props: Parameters<typeof CapabilityCalendarEventRow>[0]): ReactElement {
  const resolveText = useCalendarTestTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarEventRow {...props} /></CalendarTextProvider>
}

export function CalendarInspector(props: Parameters<typeof CapabilityCalendarInspector>[0]): ReactElement {
  const resolveText = useCalendarTestTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarInspector {...props} /></CalendarTextProvider>
}

export function CalendarReleaseTimeRow(props: Omit<Parameters<typeof CapabilityCalendarReleaseTimeRow>[0], 'client'> & {
  client: CalendarReleaseTimeClientPort
}): ReactElement {
  const resolveText = useCalendarTestTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarReleaseTimeRow {...props} /></CalendarTextProvider>
}

export function DivisionBackfillAction(props: Parameters<typeof CapabilityDivisionBackfillAction>[0]): ReactElement {
  return <CapabilityDivisionBackfillAction {...props} client={props.client ?? macroEconomicCalendarClient} />
}

export function EconomicCalendarEventDetail(props: Parameters<typeof CapabilityEconomicCalendarEventDetail>[0]): ReactElement {
  const resolveText = useCalendarTestTextKey()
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
  const resolveText = useCalendarTestTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityMarketCalendarInspector {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}

export function MarketCalendarSourceStatus(props: Parameters<typeof CapabilityMarketCalendarSourceStatus>[0]): ReactElement {
  const resolveText = useCalendarTestTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityMarketCalendarSourceStatus {...props} /></CalendarTextProvider>
}

export function MarketValueRows(props: Parameters<typeof CapabilityMarketValueRows>[0]): ReactElement {
  const resolveText = useCalendarTestTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityMarketValueRows {...props} /></CalendarTextProvider>
}

export function useCalendarDayBackfillEntry(
  input: Parameters<typeof useCapabilityCalendarDayBackfillEntry>[0]
): ReturnType<typeof useCapabilityCalendarDayBackfillEntry> {
  return useCapabilityCalendarDayBackfillEntry({ ...input, client: input.client ?? macroEconomicCalendarClient })
}

export function useMarketCalendar(
  input: Parameters<typeof useCapabilityMarketCalendar>[0]
): ReturnType<typeof useCapabilityMarketCalendar> {
  return useCapabilityMarketCalendar({ ...input, client: input.client ?? marketCalendarClient })
}
