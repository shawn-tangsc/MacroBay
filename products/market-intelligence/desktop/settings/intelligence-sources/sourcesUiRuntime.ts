import { createElement, useMemo } from 'react'

import type { SourcesUiResolveText, SourcesUiRuntime } from '@capabilities/data-sources'
import { BlsIcsImportAction } from '@capabilities/event-watch/ui'

import { useProductOrSentimentTextKey } from '../../shared/i18n/useProductOrSentimentTextKey'
import { resolveDerivativesText } from '@capabilities/derivatives/ui'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { coreIndicatorSourcePrefsClient } from '../../shared/ipc/coreIndicatorSourcePrefsClient'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { syncRunClient } from '../../shared/ipc/syncRunClient'
import { setSourceEnabled } from '../../shared/intelligenceSourceToggle'
import { isNetworkConnectionFailure, testSourceConnection } from '../../shared/intelligenceSourceTest'
import { openProxySettings } from '../../shared/navigation/productShellNavigation'
import { ProcessingEntryRow } from '../../pages/intelligence/ProcessingEntryRow'
import { calendarFeedRegistry } from '@capabilities/event-watch/browser'
import { MACRO_INDICATOR_CARD_KEYS, MACRO_INDICATOR_GROUPS } from '@capabilities/event-watch/browser'
import { coreIndicatorSourcePreferenceKey } from '../../../service/intelligence/macro-calendar/coreIndicatorSourcePreferenceKey'
import { gateSourceIdByProviderId } from '@capabilities/event-watch/browser'
import { metricCatalog } from '../../../service/intelligence/macro-calendar/marketCalendarMetricCatalog'
import {
  cellEnabledOrDefault,
  cellIdOf,
  DASHBOARD_TAB_MODULES,
  modulesForBusiness,
  OFFICIAL_CALENDAR_COVERAGE,
  sourceCountForBusiness,
  type DashboardCell
} from './dashboardSourceModules'
import { SOURCE_ROW_TEMPLATES, sourceRowAttributes, sourceRowView, type SourceRowTemplate } from './sourceSettingRows'

/**
 * 产品侧对数据源配置界面的**端口实现**（挂载处注入）。
 *
 * 能力层不 import 产品：这里把产品文案解析、产品 IPC 客户端、源项/日历数据与市场参数
 * 组装成 `SourcesUiRuntime`，交给 `capabilities/data-sources/ui/` 的界面使用。
 * 行为与搬迁前一致——每个端口都只是把现有实现原样接过去。
 */
export function buildSourcesUiRuntime(resolveText: SourcesUiResolveText): SourcesUiRuntime {
  return {
    resolveText,
    clients: {
      intelligenceSources: intelligenceSourcesClient,
      coreIndicatorSourcePrefs: coreIndicatorSourcePrefsClient,
      macroEconomicCalendar: {
        previewManualBlsIcs: macroEconomicCalendarClient.previewManualBlsIcs,
        importManualBlsIcs: macroEconomicCalendarClient.importManualBlsIcs
      },
      syncRun: syncRunClient
    },
    sourceControl: {
      setSourceEnabled,
      testSourceConnection,
      isNetworkConnectionFailure
    },
    calendar: {
      feedOf: (sourceId) => (calendarFeedRegistry as Readonly<Record<string, {
        owner?: string
        coveredBy?: string
        providerId?: string
        providerDisplayName?: string
      }>>)[sourceId],
      macroIndicatorGroups: MACRO_INDICATOR_GROUPS,
      macroIndicatorCardKeys: MACRO_INDICATOR_CARD_KEYS,
      metricCatalog,
      coreIndicatorSourcePreferenceKey,
      gateSourceIdByProviderId
    },
    market: {
      collectJobPrefix: 'market-intelligence.collect:',
      modulesForBusiness,
      sourceCountForBusiness,
      cellIdOf: (moduleId, cell) => cellIdOf(moduleId, cell as DashboardCell),
      cellEnabledOrDefault,
      dashboardTabModules: DASHBOARD_TAB_MODULES,
      officialCoverage: OFFICIAL_CALENDAR_COVERAGE
    },
    sourceRows: {
      templates: SOURCE_ROW_TEMPLATES,
      view: (template, view) => sourceRowView(template as SourceRowTemplate, view),
      attributes: (template, sourceId) => sourceRowAttributes(template as SourceRowTemplate, sourceId)
    },
    navigation: { openProxySettings },
    components: {
      ProcessingEntryRow,
      sourceRowAction: (sourceId) => sourceId === 'macro-calendar-bls'
        ? createElement(BlsIcsImportAction, { resolveText, client: macroEconomicCalendarClient })
        : null
    }
  }
}

export function useSourcesUiRuntime(): SourcesUiRuntime {
  const language = useShellLanguage()
  const resolveProductText = useProductOrSentimentTextKey()
  /** 产品键优先；永续持仓那格的标题键已随能力包搬走（`positioning.title`），查不到时落到包内码表。 */
  const resolveText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveProductText(key, params) || resolveDerivativesText(language, key, params),
    [resolveProductText, language]
  )
  return useMemo<SourcesUiRuntime>(() => buildSourcesUiRuntime(resolveText), [resolveText])
}
