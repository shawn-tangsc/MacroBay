import type { productText } from '../../shared/i18n/productText'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { openIntelligenceSourcesSettings } from '../../shared/navigation/productShellNavigation'
import { formatReadableAnalysisValue, readableAnalysisName } from '../../../contracts/marketAnalysisReadableText'
import { crossAssetSignedValue } from '../../features/industry/cross-asset/crossAssetFormat'
import {
  CalendarTextProvider, MarketCalendarCard, type CalendarCardFormat,
  type CalendarCardReactionReader, useCalendarCardData
} from '@capabilities/event-watch/ui'
import { useSampleNow } from './SampleModeProvider'
import { formatDashboardNotional } from '@capabilities/derivatives/ui'
import { calendarCardDataRuntime } from './calendarCardDataRuntime'
import { useDataChangeRevision } from './useDataChangeRevision'

const cardFormat: CalendarCardFormat = {
  readableName: (names, kind, id) => readableAnalysisName(names as never, kind, id),
  formatValue: (value, unit, locale) => formatReadableAnalysisValue(value, unit, locale),
  signedValue: crossAssetSignedValue,
  formatNotional: formatDashboardNotional
}

/**
 * 看板里那张宏观日历卡：只做「文案拼装 + 接线」，数据由能力包的 `useCalendarCardData` 读，
 * 读口运行时与采集写库重读计数在这里注入。
 *
 * 挂载处负责产品侧注入：文案解析器走 `CalendarTextProvider`，共用格式化函数经 `format` 传入，
 * 导航动作与示例模式时钟也在这里递进去；能力包不 import 产品。
 */
export function AnalysisDashboardCalendarCard({ asOf, locale, readReaction, text, selectedEventKey, onOpenCalendar, onSelectEvent }: Readonly<{
  asOf: string
  locale: 'zh' | 'en'
  readReaction?: CalendarCardReactionReader
  text: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']
  selectedEventKey?: string
  onOpenCalendar: (month: string, eventKey?: string) => void
  onSelectEvent: (eventKey: string, label: string, month: string) => void
}>): React.ReactElement {
  const resolveText = useProductTextKey()
  const sampleNow = useSampleNow()
  const revision = useDataChangeRevision({ panel: 'economic-calendar' })
  const cardData = useCalendarCardData({
    asOf, locale, runtime: calendarCardDataRuntime, revision,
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
      onOpenSourcesSettings={openIntelligenceSourcesSettings}
      now={sampleNow}
      onOpenCalendar={(month) => onOpenCalendar(month)}
      onOpenEventInCalendar={(eventKey, month) => onOpenCalendar(month, eventKey)}
      onSelectEvent={onSelectEvent}
      selectedEventKey={selectedEventKey}
      onRefresh={cardData.reload}
    />
  </CalendarTextProvider>
}
