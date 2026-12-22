import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'

import type { SourceProfileStore } from '@capabilities/data-sources'

import { buildAnalysisTaskMessages } from '../analysis/analysisTaskMessage'
import { INTELLIGENCE_MONKEY_AGENT_ID } from '../agents/roles'
import { createNewsSentimentLocalAsk } from '../news-sentiment/newsSentimentLocalAsk'
import type { NewsSentimentSettings } from '../schema/newsSentiment'
import { createSquareHotTopicsCollector, type PlatformPageRead } from '../square-hot-topics/squareHotTopicsCollector'
import { createSquareHotTopicsJob, SQUARE_HOT_TOPICS_SOURCE_ID } from '../square-hot-topics/squareHotTopicsJob'
import {
  processSquareHotTopicsBatch,
  type SquareHotTopicsAskPort
} from '../square-hot-topics/squareHotTopicsProcessing'
import {
  runSquareHotTopicsDailySummary,
  runSquareHotTopicsPatrol
} from '../square-hot-topics/squareHotTopicsPatrolRun'
import { createSquareHotTopicsStore, squareHotTopicsStoragePolicy } from '../square-hot-topics/squareHotTopicsStore'
import { setSquareHotTopicsReader } from '../square-hot-topics/squareHotTopicsTool'

/**
 * 广场热点采集/判读的运行时块（从 intelligenceSelfRuntime 抽出，保持职责聚焦与文件体积）。
 * 行为与原内联实现一致：启动采集 job、读最新热点并暴露巡查投影。
 */
export function createIntelligenceSquareHotTopicsRuntime(input: Readonly<{
  dataDir: string
  jobRuntime: CapabilityRuntimePorts['jobRuntime']
  log?: CapabilityRuntimePorts['log']
  readPlatformPage?: CapabilityRuntimePorts['readPlatformPage']
  structuredModelInvocation: CapabilityRuntimePorts['structuredModelInvocation']
  profileStore: SourceProfileStore
  getNewsSentimentSettings: () => Promise<NewsSentimentSettings>
  getTimeZone: () => string
}>) {
  const { dataDir, profileStore } = input
  const squareHotTopicsStore = createSquareHotTopicsStore(join(dataDir, squareHotTopicsStoragePolicy.fileName))
  const squareHotTopicsCollector = createSquareHotTopicsCollector({
    readPage: input.readPlatformPage as PlatformPageRead | undefined,
    now: () => new Date().toISOString(),
    publish: (capture) => squareHotTopicsStore.replaceCapture(capture)
  })
  const hotTopicsInvocation = createAnalysisInvocation({
    resolveRuntime: async () => resolveAnalysisAuthorRuntime(INTELLIGENCE_MONKEY_AGENT_ID),
    timeoutMs: 90_000,
    buildTaskMessages: buildAnalysisTaskMessages
  })
  const askLocal = createNewsSentimentLocalAsk({
    getSettings: input.getNewsSentimentSettings,
    ...(input.structuredModelInvocation.invokeText === undefined ? {} : {
      invokeText: async (request) => {
        const result = await input.structuredModelInvocation.invokeText!(request)
        if (!result.ok) return { ok: false as const, errorCode: result.errorCode }
        return 'text' in result ? { ok: true as const, text: result.text } : { ok: false as const, errorCode: 'model-unavailable' }
      }
    })
  })
  const askAgent: SquareHotTopicsAskPort = async (messages) => {
    const result = await hotTopicsInvocation.invokeText({
      taskId: `square-hot-topics:${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      messages: messages.map((message) => ({ role: message.role, content: message.content })),
      timeoutMs: 90_000
    })
    return result.ok ? { ok: true, text: result.text } : { ok: false, code: result.errorCode }
  }
  const squareHotTopicsJob = createSquareHotTopicsJob({
    jobRuntime: input.jobRuntime,
    collect: () => squareHotTopicsCollector.collect(),
    process: async () => {
      const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) =>
        input.log?.(level, message, fields)
      const notRequested: SquareHotTopicsAskPort = async () => ({ ok: false, code: 'not-requested' })
      const processed = await processSquareHotTopicsBatch({
        store: squareHotTopicsStore,
        askLocal,
        askAgent: notRequested,
        now: () => new Date().toISOString(),
        log
      })
      await runSquareHotTopicsPatrol({
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        log,
        ...(processed.localFailure === undefined ? {} : { localModelFailure: processed.localFailure })
      })
      await runSquareHotTopicsDailySummary({
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        timeZone: input.getTimeZone(),
        log
      })
    },
    isEnabled: async () => (await profileStore.resolveProfile(SQUARE_HOT_TOPICS_SOURCE_ID))?.enabled === true,
    log: (entry) => input.log?.(entry.level, entry.message, entry.fields),
    catchUpDue: () => {
      const latest = squareHotTopicsStore.readLatest(new Date().toISOString())
      return latest === undefined || latest.stale
    }
  })
  squareHotTopicsJob.start()
  void (async () => {
    try { await squareHotTopicsJob.sync() } catch { /* sync 自己已经写过 detail 日志 */ }
    try { await squareHotTopicsJob.catchUp() } catch (error) {
      input.log?.('warn', 'Square hot topics catch-up failed', {
        marker: 'mi.square-hot-topics.capture',
        state: 'failed',
        reason: error instanceof Error ? error.name : 'Error'
      })
    }
  })()
  setSquareHotTopicsReader((now) => squareHotTopicsStore.readLatest(now))
  const readPatrol = () => ({
    rounds: squareHotTopicsStore.listPatrolRounds().map((round) => {
      let change: { newTopics: string[]; dropped: string[]; surges: string[] } = { newTopics: [], dropped: [], surges: [] }
      try {
        const parsed = JSON.parse(round.changeJson) as Partial<typeof change>
        change = {
          newTopics: Array.isArray(parsed.newTopics) ? parsed.newTopics : [],
          dropped: Array.isArray(parsed.dropped) ? parsed.dropped : [],
          surges: Array.isArray(parsed.surges) ? parsed.surges : []
        }
      } catch { change = { newTopics: [], dropped: [], surges: [] } }
      return {
        at: round.at,
        change,
        agentCalled: round.agentCalled,
        ...(round.interpretation === undefined ? {} : { interpretation: round.interpretation }),
        postWorthySnapshot: round.postWorthySnapshot,
        ...(round.failureCode === undefined ? {} : { failureCode: round.failureCode })
      }
    }),
    dailySummaries: squareHotTopicsStore.listDailySummaries()
  })
  return { squareHotTopicsJob, readPatrol }
}
