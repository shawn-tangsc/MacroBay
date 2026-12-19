import type { ReactElement } from 'react'

import { formatReadableAnalysisValue, readableAnalysisName } from '@capabilities/briefing/browser'
import { crossAssetSignedValue } from '@capabilities/market-watch/ui'
import { formatDashboardNotional } from '@capabilities/derivatives/ui'
import { CalendarTextProvider, type CalendarTextResolver } from '../calendar/CalendarTextContext'
import { MarketCalendarCard, type CalendarCardFormat, type MarketCalendarCardText } from '../calendar/MarketCalendarCard'
import { useCalendarCardData, type CalendarCardDataRuntime, type CalendarCardReactionReader } from '../calendar/useCalendarCardData'

const cardFormat: CalendarCardFormat = {
  readableName: (names, kind, id) => readableAnalysisName(names as never, kind, id),
  formatValue: (value, unit, locale) => formatReadableAnalysisValue(value, unit, locale),
  signedValue: crossAssetSignedValue,
  formatNotional: formatDashboardNotional
}

/** 卡片需要的文案切片（产品整块 portal 文案结构上满足它；能力包不持有文案表）。 */
export type AnalysisDashboardCalendarCardText = Readonly<{
  calendarCard: Omit<MarketCalendarCardText, 'assets' | 'readableNames'>
  dashboard: Readonly<{ crossAsset: Readonly<{ assets: MarketCalendarCardText['assets'] }> }>
  analysisWorkspace: Readonly<{ readableNames: MarketCalendarCardText['readableNames'] }>
}>

/**
 * 看板里那张宏观日历卡：只做「文案拼装 + 接线」，数据由 `useCalendarCardData` 读。
 * 读口运行时、重读计数、文案解析器与导航动作都由挂载处注入；能力包不 import 产品。
 */
export function AnalysisDashboardCalendarCard({ asOf, locale, readReaction, text, selectedEventKey, onOpenCalendar, onSelectEvent, revision, runtime, resolveText, onOpenSourcesSettings }: Readonly<{
  asOf: string
  locale: 'zh' | 'en'
  readReaction?: CalendarCardReactionReader
  text: AnalysisDashboardCalendarCardText
  selectedEventKey?: string
  revision: number
  runtime: CalendarCardDataRuntime
  resolveText: CalendarTextResolver
  onOpenSourcesSettings: () => void
  onOpenCalendar: (month: string, eventKey?: string) => void
  onSelectEvent: (eventKey: string, label: string, month: string) => void
}>): ReactElement {
  const cardData = useCalendarCardData({
    asOf, locale, runtime, revision,
    ...(readReaction ? { readReaction } : {})
  })
  return <CalendarTextProvider resolveText={resolveText}>
    <MarketCalendarCard
      projection={cardData.projection}
      state={cardData.state}
      sourcesState={cardData.sourcesState}
      calendarExtras={cardData.calendarExtras}
      stale={cardData.stale}
      text={{
        ...text.calendarCard,
        // 卡片自带短类别名：日历页那套长名在 84px 轨道里会被裁掉。
        categories: text.calendarCard.categories,
        assets: text.dashboard.crossAsset.assets,
        // 日历里的字段名跟读者语言；只有已发布的结论正文保留模型输出语言。
        readableNames: text.analysisWorkspace.readableNames
      }}
      format={cardFormat}
      onOpenSourcesSettings={onOpenSourcesSettings}
      onOpenCalendar={(month) => onOpenCalendar(month)}
      onOpenEventInCalendar={(eventKey, month) => onOpenCalendar(month, eventKey)}
      onSelectEvent={onSelectEvent}
      selectedEventKey={selectedEventKey}
      onRefresh={cardData.reload}
    />
  </CalendarTextProvider>
}
