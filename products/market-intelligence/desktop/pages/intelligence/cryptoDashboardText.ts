import { productText } from '../../shared/i18n/productText'
import { marketWatchText } from '@capabilities/market-watch/ui'
import type { DashboardEconomicCalendarState } from './dashboardEconomicCalendarModel'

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
  macroReleaseDynamics: {
    calendarAction: string
    sourceName: string
    sourceStates: Record<DashboardEconomicCalendarState['state'], string>
    manageSettings: string
  }
  capitalConditions: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['capitalConditions']
  policyPath: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['policyPath']
  cellState: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['cellState']
  dailyBriefing: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['dailyBriefing']
}
