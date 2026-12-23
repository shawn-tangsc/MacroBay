import type { SourcesUiRuntime } from '@capabilities/data-sources'
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import {
  newsCellEnabledOrDefault,
  newsCellIdOf,
  newsSentimentSourceModule
} from './newsSourcesModel'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../schema/newsSentiment'

/**
 * 舆情源项配置的 **data-sources 运行时**（2026-12-19 S2）：产品 `sourcesUiRuntime` 里舆情那一块
 * 搬进能力包。
 *
 * 只写方法 id + 舆情自己的纯数据；不写产品 id、不 import 产品。舆情这一面只用到
 * `market.modulesForBusiness('sentiment')` / `cellIdOf` / `cellEnabledOrDefault` /
 * `sourceRows.attributes`——其余为了满足端口类型给最小实现。
 */
export function createNewsSourcesRuntime(
  resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => string
): SourcesUiRuntime {
  const call = (method: string, payload?: unknown): Promise<unknown> => invokeRegisteredMethod(method, payload)
  const intelligenceSources = {
    getPageState: (sourceId?: string) => call('intelligenceSources.getPageState', sourceId === undefined ? {} : { sourceId }) as never,
    listProfiles: () => call('intelligenceSources.listProfiles') as never,
    getSettingsView: () => call('intelligenceSources.getSettingsView') as never,
    revealCredential: (sourceId: string) => call('intelligenceSources.revealCredential', { sourceId }) as never,
    setCalendarEnabled: (sourceId: string, enabled: boolean) =>
      call('intelligenceSources.setCalendarEnabled', { sourceId, enabled }) as never,
    saveProfile: (input: never) => call('intelligenceSources.saveProfile', input) as never,
    setEnabled: (sourceId: string, enabled: boolean) => call('intelligenceSources.setEnabled', { sourceId, enabled }) as never,
    testCredentials: (input: never) => call('intelligenceSources.testCredentials', input) as never,
    runNow: (sourceId: string) => call('intelligenceSources.runNow', { sourceId }) as never,
    replayWindow: (input: never) => call('intelligenceSources.replayWindow', input) as never,
    getHealth: (sourceId: string) => call('intelligenceSources.getHealth', { sourceId }) as never,
    testConnection: (sourceId: string) => call('intelligenceSources.testConnection', { sourceId }) as never
  }

  return {
    resolveText,
    clients: {
      intelligenceSources: intelligenceSources as never,
      coreIndicatorSourcePrefs: {
        read: () => call('intelligence.coreIndicatorSources.read') as never,
        write: (preferenceKey: string, enabled: boolean) =>
          call('intelligence.coreIndicatorSources.set', { preferenceKey, enabled }) as never
      },
      macroEconomicCalendar: {
        previewManualBlsIcs: ((input: unknown) => call('intelligence.macro.economicCalendar.previewManualBlsIcs', input)) as never,
        importManualBlsIcs: ((input: unknown) => call('intelligence.macro.economicCalendar.importManualBlsIcs', input)) as never
      },
      syncRun: {
        list: ((query: unknown) => call('intelligence.syncRuns.list', query)) as never,
        aggregates: (() => call('intelligence.syncRuns.aggregates', undefined)) as never
      }
    },
    sourceControl: {
      // 舆情这一面不渲染来源详情，所以这些动作不会触发；保留形状即可（被调用时走同一批方法）。
      setSourceEnabled: async (target, enabled) => {
        if (target.kind === 'market') {
          const result = await intelligenceSources.setEnabled(target.sourceId, enabled) as { state?: string; reasonCode?: string }
          if (result && 'state' in result && result.state === 'rejected') throw new Error(result.reasonCode ?? 'rejected')
          return
        }
        const result = await intelligenceSources.setCalendarEnabled(target.sourceId, enabled) as { ok?: boolean; failureCode?: string }
        if (result && 'ok' in result && result.ok === false) throw new Error(result.failureCode ?? 'source-toggle-failed')
      },
      testSourceConnection: async () => ({ ok: false, unsupported: true }),
      isNetworkConnectionFailure: (result) =>
        !result.ok && result.unsupported !== true && result.failureCode !== undefined
          && ['transport-unavailable', 'response-unavailable', 'request-timeout'].includes(result.failureCode)
    },
    calendar: {
      feedOf: () => undefined,
      macroIndicatorGroups: [],
      macroIndicatorCardKeys: [],
      metricCatalog: () => new Map(),
      coreIndicatorSourcePreferenceKey: (metricKey, providerId) => `${metricKey}:${providerId}`,
      gateSourceIdByProviderId: {}
    },
    market: {
      collectJobPrefix: '',
      modulesForBusiness: (business) => business === 'sentiment' ? [newsSentimentSourceModule] : [],
      sourceCountForBusiness: (business) => business === 'sentiment' ? NEWS_SENTIMENT_SOURCE_IDS.length : 0,
      cellIdOf: newsCellIdOf,
      cellEnabledOrDefault: newsCellEnabledOrDefault,
      dashboardTabModules: [newsSentimentSourceModule],
      officialCoverage: {}
    },
    sourceRows: {
      templates: {
        enabled: 'setting:sources.enabled@<sourceId>',
        collectionPreset: 'setting:sources.collection-preset@<sourceId>'
      },
      view: (_template, view) => ({ descriptor: { labelText: undefined }, value: view, visible: true }),
      attributes: (template, sourceId) => ({
        'data-setting-key': template.replace('<sourceId>', sourceId),
        'data-setting-template': template,
        'data-source-row': sourceId
      })
    },
    navigation: { openProxySettings: () => undefined },
    components: {
      ProcessingEntryRow: () => null
    }
  }
}
