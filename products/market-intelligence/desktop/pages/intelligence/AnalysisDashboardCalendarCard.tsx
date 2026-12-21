/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import type { ReactElement } from 'react'
import {
  AnalysisDashboardCalendarCard as CapabilityAnalysisDashboardCalendarCard, createCalendarCardDataRuntime,
  macroEconomicCalendarClient, marketCalendarClient, type CalendarCardReactionReader
} from '@capabilities/event-watch/ui'
import { intelligenceSourcesClient } from '@capabilities/data-sources/ui'
import type { productText } from '../../shared/i18n/productText'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { openIntelligenceSourcesSettings } from '../../shared/navigation/productShellNavigation'
import { formatReadableAnalysisValue, readableAnalysisName } from '@capabilities/briefing/browser'
import { crossAssetSignedValue } from '@capabilities/market-watch/ui'
import { formatDashboardNotional } from '@capabilities/derivatives/ui'
import type { CalendarCardFormat } from '@capabilities/event-watch/ui'
import { useDataChangeRevision } from '@capabilities/data-sources/ui'
import { analysisWorkspacePolicy } from '../../../contracts/analysisWorkspaceContracts'

const calendarCardDataRuntime = createCalendarCardDataRuntime({
  official: macroEconomicCalendarClient,
  market: marketCalendarClient,
  readPanelView: () => intelligenceSourcesClient.getPanelView('economic-calendar')
})

const cardFormat: CalendarCardFormat = {
  readableName: (names, kind, id) => readableAnalysisName(names as never, kind, id),
  formatValue: (value, unit, locale) => formatReadableAnalysisValue(value, unit, locale),
  signedValue: crossAssetSignedValue,
  formatNotional: formatDashboardNotional
}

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
  const revision = useDataChangeRevision({ productId: analysisWorkspacePolicy.productId, panel: 'economic-calendar' })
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
    format={cardFormat}
  />
}
