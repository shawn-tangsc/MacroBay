import type { productText } from '../../shared/i18n/productText'
import { MarketCalendarCard } from './MarketCalendarCard'
import type { useCalendarCardData } from './useCalendarCardData'

/**
 * 看板里那张宏观日历卡：只做「文案拼装 + 接线」，状态与数据仍由布局的 `useCalendarCardData` 持有。
 *
 * 为什么单独成文件：布局贴着 500 行上限（2026-12-01 又一次顶到 507），这张卡的文案映射有 15 行，
 * 抽出来后布局回到门禁以内；此处不含任何判据。
 */
export function AnalysisDashboardCalendarCard({ cardData, text, selectedEventKey, onOpenCalendar, onSelectEvent }: Readonly<{
  cardData: ReturnType<typeof useCalendarCardData>
  text: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']
  selectedEventKey?: string
  onOpenCalendar: (month: string, eventKey?: string) => void
  onSelectEvent: (eventKey: string, label: string, month: string) => void
}>): React.ReactElement {
  return <MarketCalendarCard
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
    onOpenCalendar={(month) => onOpenCalendar(month)}
    onOpenEventInCalendar={(eventKey, month) => onOpenCalendar(month, eventKey)}
    onSelectEvent={onSelectEvent}
    selectedEventKey={selectedEventKey}
    onRefresh={cardData.reload}
  />
}
