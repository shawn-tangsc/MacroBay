import { productText } from '../../shared/i18n/productText'
import { marketWatchText } from '@capabilities/market-watch/ui'
import type { DashboardEconomicCalendarState } from '@capabilities/event-watch/ui'

/** 看板跨资产面板的文案：归 market-watch 能力包，产品表不再留副本。 */
export function dashboardCrossAssetText(language: 'zh-CN' | 'en-US') {
  return marketWatchText[language].pages.intelligence.portal.dashboard.crossAsset
}

/**
 * 看板自己那一份文案形状：宿主把产品文案装配成它，面板只认这里列出的键。
 */
export type CryptoDashboardText = {
  workspaceLabel: string
  title: string
  description: string
  configureSources: string
  positionReview: string
  macroReleaseDynamics: {
    calendarAction: string
    sourceName: string
    sourceStates: Record<DashboardEconomicCalendarState['state'], string>
    manageSettings: string
  }
  policyPath: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['policyPath']
  cellState: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['cellState']
  dailyBriefing: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['dailyBriefing']
}

/**
 * 日历休市标记的两句产品文案选择器（原本在 `macroIndicatorDrawerText.ts`）：
 * 句子仍在产品文案表，这里只映射键名，供宏观指标抽屉的 slots 注入。
 */
export function holidayMarkersCopy(locale: 'zh-CN' | 'en-US'): Readonly<{
  off: string; help: string; unreadable: string; unreadableHelp: string
}> {
  const { markersOff, markersOffNote, unreadable, note } =
    productText[locale].pages.intelligence.portal.calendar.holiday
  return { off: markersOff, help: markersOffNote, unreadable, unreadableHelp: note.unreadable }
}
