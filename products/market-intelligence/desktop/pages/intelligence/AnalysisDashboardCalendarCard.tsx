/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import type { ReactElement } from 'react'
import {
  AnalysisDashboardCalendarCard as CapabilityAnalysisDashboardCalendarCard, type CalendarCardReactionReader
} from '@capabilities/event-watch/ui'
import type { productText } from '../../shared/i18n/productText'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { openIntelligenceSourcesSettings } from '../../shared/navigation/productShellNavigation'
import { calendarCardDataRuntime } from './calendarCardDataRuntime'
import { useDataChangeRevision } from './useDataChangeRevision'

export function AnalysisDashboardCalendarCard({ asOf, locale, readReaction, text, selectedEventKey, onOpenCalendar, onSelectEvent }: Readonly<{
  asOf: string
  locale: 'zh' | 'en'
  readReaction?: CalendarCardReactionReader
  text: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']
  selectedEventKey?: string
  onOpenCalendar: (month: string, eventKey?: string) => void
  onSelectEvent: (eventKey: string, label: string, month: string) => void
}>): ReactElement {
  const resolveText = useProductTextKey()
  const revision = useDataChangeRevision({ panel: 'economic-calendar' })
  return <CapabilityAnalysisDashboardCalendarCard
    asOf={asOf}
    locale={locale}
    {...(readReaction ? { readReaction } : {})}
    text={text}
    selectedEventKey={selectedEventKey}
    revision={revision}
    runtime={calendarCardDataRuntime}
    resolveText={resolveText}
    onOpenSourcesSettings={openIntelligenceSourcesSettings}
    onOpenCalendar={onOpenCalendar}
    onSelectEvent={onSelectEvent}
  />
}
