import { join } from 'node:path'

import { registerPlatformAnalysisRuntimeFactory } from '@platform/desktop/main/analysisRuntimeAssembly'
import { currentCapabilityQueryDispatch } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import { createMarketAnalysisSettingsService } from '@platform/settings/store/marketAnalysisSettingsService'
import { createMarketAnalysisSettingsJsonStorage, createMarketAnalysisSettingsStore } from '@platform/settings/store/marketAnalysisSettingsStore'
import { createModelNetworkReadinessGate } from '@platform/ai/analysis-run/run/modelNetworkReadiness'
import {
  configuredIntelligenceNewsAccess,
  configuredIntelligenceRuntime,
  createNewsAnalysisBaselineStore,
  newsAnalysisBaselinePolicy
} from '@capabilities/intelligence'

import { registerMarketAnalysisRuntime, type MarketAnalysisRuntime } from '@capabilities/briefing'
import { analysisModelVocabulary } from '../../catalogs/analysisModelVocabulary'
import { marketAnalysisInitialRequestIdentity } from '../../catalogs/analysisRunRequestIdentity'
import { marketAnalysisSignalWiring } from '../../catalogs/analysisSignalPolicy'
import { analysisManualEntryWiring, registerMarketAnalysisIpc } from './analysisRunIpc'

/**
 * 平台 AR 运行时装配入口（产品 catalog 侧）：平台 `capabilityAssembly` 在能力全部 configure 后
 * 用自己的 `CapabilityRuntimePorts` 调工厂；这里只把产品身份/策略、能力读口与 AR IPC 方法名交给它。
 */
registerPlatformAnalysisRuntimeFactory((ports) => {
  const resolved = configuredIntelligenceRuntime()
  const news = configuredIntelligenceNewsAccess()
  const dispatch = currentCapabilityQueryDispatch()
  if (resolved === undefined || news === undefined || dispatch === undefined) return undefined
  const settingsService = createMarketAnalysisSettingsService({
    store: createMarketAnalysisSettingsStore(
      createMarketAnalysisSettingsJsonStorage(join(ports.dataDir, 'intelligence-analysis-settings.json')),
      ports.now
    ),
    now: ports.now
  })
  let baseline: ReturnType<typeof createNewsAnalysisBaselineStore> | undefined
  try {
    baseline = createNewsAnalysisBaselineStore(join(ports.dataDir, newsAnalysisBaselinePolicy.fileName))
  } catch {
    baseline = undefined
  }
  const runtime = registerMarketAnalysisRuntime({
    vocabulary: analysisModelVocabulary,
    identity: marketAnalysisInitialRequestIdentity,
    signalWiring: marketAnalysisSignalWiring,
    jobRuntime: ports.jobRuntime,
    pipeline: {
      listItems: resolved.reads.listItems,
      listRevisions: resolved.reads.listRevisions
    } as never,
    publicQueryService: dispatch,
    structuredModelInvocation: ports.structuredModelInvocation,
    dataDir: ports.dataDir,
    now: ports.now,
    timeZone: ports.getTimeZone,
    getAppLanguage: ports.getAppLanguage,
    settingsService,
    ...(news.newsBodyEnrichment === undefined ? {} : { newsBodyEnrichment: news.newsBodyEnrichment }),
    magnitudeOf: news.magnitudeOf,
    newsPushMagnitudeOf: news.newsPushMagnitudeOf,
    newsJudgementOf: resolved.reads.newsJudgementOf,
    ...(resolved.reads.queryNewsSentiment === undefined
      ? {}
      : { newsSentimentQuery: { query: (input: unknown) => resolved.reads.queryNewsSentiment!.query(input as never) } as never }),
    latestNewsSentiment: resolved.reads.latestNewsSentiment,
    latestNewsSentimentByStoryKey: news.latestNewsSentimentByStoryKey as never,
    escalationByItemId: news.escalationByItemId as never,
    newsBodyOf: news.newsBodyOf,
    ...(baseline === undefined ? {} : { newsAnalysisBaseline: baseline }),
    onSignalsQueued: news.onSignalsQueued as never,
    ...(resolved.reads.readItem === undefined ? {} : { readItem: resolved.reads.readItem }),
    ...(ports.webEvidence === undefined ? {} : { webEvidence: ports.webEvidence }),
    submitNotification: (request) => ports.notifications.submit(request),
    networkReadiness: createModelNetworkReadinessGate({
      getProviderState: ports.getProviderState,
      fetch: ports.platformFetch as never,
      ...(ports.log === undefined ? {} : { log: ports.log })
    })
  }) as MarketAnalysisRuntime

  return {
    runtime,
    repository: runtime.repository,
    registerIpc: (register) => {
      const eventWatch = ports.readPorts.get<Readonly<{
        queryMacroEconomicCalendarMonth?: (input: unknown) => unknown
        queryMarketCalendarMonth?: (input: unknown) => unknown
      }>>('event-watch')
      registerMarketAnalysisIpc(register, runtime.repository, {
        queryMacroEconomicCalendarMonth: (input) => eventWatch?.queryMacroEconomicCalendarMonth?.(input) as never,
        queryMarketCalendarMonth: (input) => (eventWatch?.queryMarketCalendarMonth?.(input) ?? {
          state: 'unavailable', failureCode: 'query-unavailable'
        }) as never
      }, {
        requestInitialAnalysis: runtime.requestInitialAnalysis,
        ...analysisManualEntryWiring(runtime as never),
        getAnalysisSettings: runtime.getSettings,
        updateAnalysisSettings: runtime.updateSettings,
        sendConclusion: (input) => runtime.sendConclusion(input),
        queryModuleSignalRead: async (input) => currentCapabilityQueryDispatch()?.queryModuleSignalRead(input)
      })
    },
    dispose: () => {
      try { baseline?.close?.() } catch { /* baseline 打不开时本来就没有 */ }
      runtime.dispose()
    }
  }
})
