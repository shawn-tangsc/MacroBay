import { useMemo } from 'react'

import type { SourcesUiResolveText, SourcesUiSiteRuntime } from '@capabilities/data-sources'
import { resolveDerivativesText } from '@capabilities/derivatives/ui'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { useProductOrSentimentTextKey } from '../../shared/i18n/useProductOrSentimentTextKey'
import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { syncRunClient } from '../../shared/ipc/syncRunClient'
import { setSourceEnabled } from '../../shared/intelligenceSourceToggle'
import { isNetworkConnectionFailure, testSourceConnection } from '../../shared/intelligenceSourceTest'
import { openProxySettings } from '../../shared/navigation/productShellNavigation'
import { calendarFeedRegistry } from '@capabilities/event-watch/browser'
import { DASHBOARD_SOURCE_MODULES } from './dashboardSourceModules'
import { SOURCE_ROW_TEMPLATES, sourceRowAttributes, sourceRowView, type SourceRowTemplate } from './sourceSettingRows'

/**
 * 产品侧对**站点级数据源配置界面**的端口实现（挂载处注入）。
 *
 * S9 收口后源项级设置（业务格 / 核心指标 / 内容处理入口 / ICS 行内动作）已归各能力包
 * `settings/`，这里只留站点配置（来源树、站点详情、启用/测试、运行日志）需要的端口。
 */
export function buildSourcesUiRuntime(resolveText: SourcesUiResolveText): SourcesUiSiteRuntime {
  return {
    resolveText,
    clients: {
      intelligenceSources: intelligenceSourcesClient,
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
      }>>)[sourceId]
    },
    market: {
      dashboardTabModules: DASHBOARD_SOURCE_MODULES
    },
    sourceRows: {
      templates: SOURCE_ROW_TEMPLATES,
      view: (template, view) => sourceRowView(template as SourceRowTemplate, view),
      attributes: (template, sourceId) => sourceRowAttributes(template as SourceRowTemplate, sourceId)
    },
    navigation: { openProxySettings },
    components: {}
  }
}

export function useSourcesUiRuntime(): SourcesUiSiteRuntime {
  const language = useShellLanguage()
  const resolveProductText = useProductOrSentimentTextKey()
  /** 产品键优先；能力包专属标题键（如 positioning.title）查不到时落到包内码表。 */
  const resolveText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveProductText(key, params) || resolveDerivativesText(language, key, params),
    [resolveProductText, language]
  )
  return useMemo<SourcesUiSiteRuntime>(() => buildSourcesUiRuntime(resolveText), [resolveText])
}
