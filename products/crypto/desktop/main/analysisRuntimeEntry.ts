import { join } from 'node:path'

import { registerPlatformAnalysisRuntimeFactory } from '@platform/desktop/main/analysisRuntimeAssembly'
import { currentCapabilityQueryDispatch } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import { createMarketAnalysisSettingsService } from '@platform/settings/store/marketAnalysisSettingsService'
import { createMarketAnalysisSettingsJsonStorage, createMarketAnalysisSettingsStore } from '@platform/settings/store/marketAnalysisSettingsStore'
import { createModelNetworkReadinessGate } from '@platform/ai/analysis-run/run/modelNetworkReadiness'
import { setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import {
  bindNewsSentimentAnalysisRuntime,
  configuredIntelligenceNewsAccess,
  configuredIntelligenceRuntime,
  createNewsAnalysisBaselineStore,
  newsAnalysisBaselinePolicy
} from '@capabilities/intelligence'

import { agentRoles, analysisRoleForTrigger, registerMarketAnalysisRuntime, type AnalysisRun, type AnalysisSummary, type MarketAnalysisRuntime } from '@capabilities/briefing'
import { submitInternalCandidate } from '@capabilities/we-media'
import { configureCalendarInternalCandidateWriter } from '@capabilities/event-watch'
import { analysisModelVocabulary } from '../../catalogs/analysisModelVocabulary'
import { marketAnalysisInitialRequestIdentity } from '../../catalogs/analysisRunRequestIdentity'
import { marketAnalysisSignalWiring } from '../../catalogs/analysisSignalPolicy'
import { analysisManualEntryWiring, registerMarketAnalysisIpc } from './analysisRunIpc'
import { registerRoosterAnalysisIpc } from './roosterIpc'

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
  // 平台分析诊断日志（旧 intelligenceModuleRuntimes 同一处接线；新闻三轮/推送诊断都从这里出）。
  setAnalysisDiagnosticLog(ports.log)
  /**
   * §9.45：分析成功带 postCard 时投观点池（product assembly 接线，只消费平台钩子）。
   * 署名/providerId 统一取角色表（PRD v72：title 作 sourceLabel/providerLabel，agentId 作 providerId）。
   * 写入失败只记日志，钩子由运行时段捕获，不改分析成功。
   */
  /**
   * §9.45：丑牛（event-watch）内部候选写口的生产装配。event-watch 只留回调口，这里把它接到
   * we-media 内部候选写口；署名/providerId 统一取角色表（丑牛 · 事件监听台 / zodiac-ox）。
   * 写失败只回结果让 event-watch 记日志，不抛不阻断解读/播报。
   */
  configureCalendarInternalCandidateWriter((candidate) => {
    try {
      const row = agentRoles.find((item) => item.agentId === candidate.providerId)
      if (row === undefined) return { ok: false as const, reason: 'role-not-found' }
      const result = submitInternalCandidate({
        pool: candidate.pool,
        text: candidate.text,
        ...(candidate.title === undefined ? {} : { title: candidate.title }),
        sourceRef: candidate.sourceRef,
        sourceLabel: row.title,
        providerId: row.agentId,
        providerLabel: row.title,
        sourcePublishedAt: candidate.sourcePublishedAt,
        eventAt: candidate.eventAt
      })
      if (!result.ok) return { ok: false as const, reason: result.reason, ...('detail' in result && typeof result.detail === 'string' ? { detail: result.detail } : {}) }
      return { ok: true as const, candidate: { id: result.candidate.id, status: result.candidate.status }, idempotent: result.idempotent }
    } catch (error) {
      return { ok: false as const, reason: 'threw', detail: error instanceof Error ? error.message : String(error) }
    }
  })
  const recordAnalysisPostCard = ({ run, summary }: Readonly<{ run: AnalysisRun; summary: AnalysisSummary }>): void => {
    const card = summary.postCard
    if (card === undefined || typeof card.text !== 'string' || card.text.trim() === '') return
    try {
      const role = analysisRoleForTrigger(run.triggerKey, run.moduleId ?? null)
      const row = role === undefined ? undefined : agentRoles.find((item) => item.agentId === role.agentId)
      if (row === undefined) {
        ports.log?.('warn', 'analysis-post-card-skipped', { runId: run.id, triggerKey: run.triggerKey, reason: 'role-not-found' })
        return
      }
      const at = Date.parse(summary.createdAt)
      const result = submitInternalCandidate({
        pool: 'view',
        text: card.text,
        sourceRef: `analysis-run:${run.id}`,
        sourceLabel: row.title,
        providerId: row.agentId,
        providerLabel: row.title,
        ...(Number.isFinite(at) ? { sourcePublishedAt: at, eventAt: at } : {})
      })
      if (!result.ok) {
        ports.log?.('warn', 'analysis-post-card-write-failed', {
          runId: run.id, reason: result.reason,
          ...('detail' in result && typeof result.detail === 'string' ? { detail: result.detail } : {})
        })
      }
    } catch (error) {
      ports.log?.('warn', 'analysis-post-card-write-failed', { runId: run.id, message: error instanceof Error ? error.message : String(error) })
    }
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
    recordNewsEventKind: news.recordNewsEventKind,
    recordNewsHandoff: news.recordNewsHandoff,
    ...(resolved.reads.queryMacroReleases === undefined ? {} : { queryMacroReleases: resolved.reads.queryMacroReleases }),
    ...(baseline === undefined ? {} : { newsAnalysisBaseline: baseline }),
    onSignalsQueued: news.onSignalsQueued as never,
    ...(resolved.reads.readItem === undefined ? {} : { readItem: resolved.reads.readItem }),
    ...(ports.webEvidence === undefined ? {} : { webEvidence: ports.webEvidence }),
    submitNotification: (request) => ports.notifications.submit(request),
    recordAnalysisPostCard,
    networkReadiness: createModelNetworkReadinessGate({
      getProviderState: ports.getProviderState,
      fetch: ports.platformFetch as never,
      ...(ports.log === undefined ? {} : { log: ports.log })
    })
  }) as MarketAnalysisRuntime

  // 新闻线的四处晚绑定：判定落库即排、升级即排、卡片自动分析读口、舆情信号列表。
  // 旧 `intelligenceModuleRuntimes` 被 191065d4d 删除后这四处在 HEAD 上无人调用，导致新新闻只进内存
  // 待冲队列、不建组不入分析队；恢复为在 AR 运行时建出后立即挂上（能力包持有判定与读口接线）。
  bindNewsSentimentAnalysisRuntime({
    repository: runtime.repository,
    requestAnalysis: runtime.requestSignalAnalysis,
    ...(baseline === undefined ? {} : { baseline }),
    ...(ports.log === undefined ? {} : { log: ports.log })
  })

  return {
    runtime,
    repository: runtime.repository,
    registerIpc: (register) => {
      const eventWatch = ports.readPorts.get<Readonly<{
        queryMacroEconomicCalendarMonth?: (input: unknown) => unknown
        queryMarketCalendarMonth?: (input: unknown) => unknown
      }>>('event-watch')
      registerRoosterAnalysisIpc(register, {
        readPorts: ports.readPorts,
        timeZone: ports.getTimeZone(),
        getLanguage: ports.getAppLanguage,
        now: ports.now
      }, async () => {
        try {
          const outcome = await runtime.requestInitialAnalysis(undefined, undefined, 'refresh', 'manual')
          return outcome.queued ? { state: 'queued' } : { state: 'unavailable', reasonCode: 'refresh-not-queued' }
        } catch (error) {
          const code = String((error as Error)?.message ?? error)
          if (code === 'analysis-not-enabled') return { state: 'not-allowed', reasonCode: 'analysis-not-enabled' }
          return { state: 'unavailable', reasonCode: code }
        }
      })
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
