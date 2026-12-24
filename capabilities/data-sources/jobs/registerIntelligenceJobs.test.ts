import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler, JobRuntime } from '@platform/jobs'
import { assertJobRunOutcome } from '@platform/jobs/contracts/jobRunOutcome'

import type { IntelligencePipeline } from '../application/intelligencePipeline'
import {
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB
} from '../contracts/jobIds'
import { zeroXRouterSourcePolicy } from '../application/zeroXRouterSourcePolicy'
import { registerIntelligenceJobs, type IntelligenceJobsDeps } from './registerIntelligenceJobs'

describe('registerIntelligenceJobs', () => {
  it('writes the collection counts into the run result, so "nothing new" and "failed" differ', async () => {
    // 判据（Chief 2026-11-07）：一次「抓到了但 0 条新」和一次「抓不到」，运行记录必须长得不一样。
    // 平台的结论只有四个计数，所以映射成：总数=解析、成功=新增、跳过=重复；失败时 失败=1 + 原因码。
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn(async () => ({ id: 'run-x' }))
    } as unknown as JobRuntime

    const collectedNothing = vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 1, fetchedBytes: 30_729, parsed: 25, appended: 0, duplicates: 25 }
    }))
    registerTestJobs(jobRuntime, { pipeline: { ...createPipelineStub(), collectSource: collectedNothing } as IntelligencePipeline })
    const collectHandler = handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!
    const okResult = vi.fn(async () => undefined)
    await collectHandler({ sourceId: 'coindesk-rss' }, createContext('ok-run', { result: okResult }))
    expect(okResult).toHaveBeenCalledWith({ counts: { total: 25, succeeded: 0, failed: 0, skipped: 25 } })

    // 抓取失败：计数归零，但带原因码 —— 与上面那条一眼可分。
    const failed = vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 0, fetchedBytes: 0, parsed: 0, appended: 0, duplicates: 0 },
      reasonCode: 'collect-failed' as const,
      reason: 'feed unreachable'
    }))
    const handlers2 = new Map<string, JobHandler>()
    registerTestJobs(
      {
        registerHandler(handlerId: string, handler: JobHandler) { handlers2.set(handlerId, handler) },
        enqueueDefinition: vi.fn(async () => ({ id: 'run-y' }))
      } as unknown as JobRuntime,
      { pipeline: { ...createPipelineStub(), collectSource: failed } as IntelligencePipeline }
    )
    let failedPayload: unknown
    const failedResult = vi.fn(async (payload: unknown) => { failedPayload = payload })
    await handlers2.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!(
      { sourceId: 'coindesk-rss' },
      createContext('fail-run', { result: failedResult })
    )
    expect(failedResult).toHaveBeenCalledWith({
      counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
      reasonCode: 'collect-failed'
    })
    // 而且这份结论必须过平台的写入校验：以前写成 `total: 0` 算不平，整轮被
    // `job-run-outcome-rejected:counts-do-not-add-up` 拒写，运行记录里就只剩那句话。
    expect(() => assertJobRunOutcome(failedPayload as never)).not.toThrow()
  })

  it('keeps parsed/appended counts in the run result for a partial failure and passes the outcome validator', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn(async () => ({ id: 'run-x' }))
    } as unknown as JobRuntime
    const partial = vi.fn(async () => ({
      queuedJobs: ['market-intelligence.normalizeRawRecords'],
      counts: { httpCalls: 2, fetchedBytes: 100, parsed: 1, appended: 1, duplicates: 0 },
      reasonCode: 'partial-failure' as const,
      reason: 'X Articles partial failure: account 3178231: HTTP 404',
      partialFailure: {
        failedCount: 1,
        total: 3,
        message: 'X Articles partial failure: account 3178231: HTTP 404'
      }
    }))
    registerTestJobs(jobRuntime, { pipeline: { ...createPipelineStub(), collectSource: partial } as IntelligencePipeline })
    const handler = handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!
    let payload: unknown
    await handler(
      { sourceId: 'x-articles' },
      createContext('partial-run', { result: async (outcome) => { payload = outcome } })
    )
    expect(payload).toEqual({
      counts: { total: 2, succeeded: 1, failed: 1, skipped: 0 },
      reasonCode: 'partial-failure'
    })
    expect(() => assertJobRunOutcome(payload as never)).not.toThrow()
  })

  it('treats an empty round marked emptyIsNormal as success, while unmarked zero-new sources still get collect.empty', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn(async () => ({ id: 'run-x' }))
    } as unknown as JobRuntime
    const xEmpty = vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 10, fetchedBytes: 232_895, parsed: 0, appended: 0, duplicates: 0 },
      emptyIsNormal: true
    }))
    registerTestJobs(jobRuntime, { pipeline: { ...createPipelineStub(), collectSource: xEmpty } as IntelligencePipeline })
    let xPayload: unknown
    const xContext = createContext('x-empty-run', { result: async (outcome) => { xPayload = outcome } })
    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!({ sourceId: 'x-articles' }, xContext)
    expect(xPayload).toEqual({ counts: { total: 0, succeeded: 0, failed: 0, skipped: 0 } })
    expect(() => assertJobRunOutcome(xPayload as never)).not.toThrow()
    expect(xContext.log).toHaveBeenCalledWith(expect.objectContaining({
      level: 'info',
      message: expect.stringContaining('Collected x-articles')
    }))
    const xLogCalls = (xContext.log as unknown as {
      mock: { calls: ReadonlyArray<readonly [Readonly<{ level: string }>]> }
    }).mock.calls
    expect(xLogCalls.every(([entry]) => entry.level === 'info')).toBe(true)

    const handlers2 = new Map<string, JobHandler>()
    const jobRuntime2 = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers2.set(handlerId, handler) },
      enqueueDefinition: vi.fn(async () => ({ id: 'run-y' }))
    } as unknown as JobRuntime
    const otherEmpty = vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 1, fetchedBytes: 100, parsed: 0, appended: 0, duplicates: 0 }
    }))
    registerTestJobs(jobRuntime2, { pipeline: { ...createPipelineStub(), collectSource: otherEmpty } as IntelligencePipeline })
    let otherPayload: unknown
    const otherContext = createContext('other-empty-run', { result: async (outcome) => { otherPayload = outcome } })
    await handlers2.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!({ sourceId: 'coindesk-rss' }, otherContext)
    expect(otherPayload).toEqual({
      counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
      reasonCode: 'collect.empty'
    })
    expect(otherContext.log).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('Collected coindesk-rss')
    }))
  })

  it('enqueues downstream jobs returned by collect and normalize handlers', async () => {
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async () => ({ id: 'run-1' }))
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) {
        handlers.set(handlerId, handler)
      },
      enqueueDefinition
    } as unknown as JobRuntime
    const pipeline = createPipelineStub()

    registerTestJobs(jobRuntime, { pipeline })

    const collectHandler = handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)
    expect(collectHandler).toBeTruthy()
    await collectHandler!(
      { sourceId: 'coindesk-rss' },
      createContext('collect-run')
    )

    expect(pipeline.collectSource).toHaveBeenCalledWith({
      sourceId: 'coindesk-rss',
      runId: 'collect-run'
    })
    expect(enqueueDefinition).toHaveBeenCalledWith(
      expect.objectContaining({
        handlerId: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
        // 这个桩里 `listItems()` 是空的 ⇒ 这一轮就是「该源首采」（建档），要一路带到评分那一步。
        payload: { sourceId: 'coindesk-rss', firstCollection: true }
      })
    )

    enqueueDefinition.mockClear()
    const normalizeHandler = handlers.get(INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB)
    expect(normalizeHandler).toBeTruthy()
    await normalizeHandler!(
      { sourceId: 'coindesk-rss' },
      createContext('normalize-run')
    )

    expect(enqueueDefinition).toHaveBeenCalledWith(
      expect.objectContaining({
        handlerId: INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
        payload: { sourceId: 'coindesk-rss', newItemIds: ['item-1'], itemIds: ['item-1'] }
      })
    )
    expect(enqueueDefinition).toHaveBeenCalledWith(
      expect.objectContaining({
        handlerId: INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
        payload: { sourceId: 'coindesk-rss', newItemIds: ['item-1'], itemIds: ['item-1'] }
      })
    )
  })

  it('leaves the flag off when the source already had items, so a normal round still rings', async () => {
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (_definition: { handlerId: string; payload: Record<string, unknown> }) => ({ id: 'run-1' }))
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition
    } as unknown as JobRuntime
    const pipeline = createPipelineStub()
    ;(pipeline.listItems as unknown as { mockReturnValue: (value: unknown) => void }).mockReturnValue([
      { itemId: 'old-1', sourceId: 'coindesk-rss', title: 'older story', publishedAt: '2026-10-20T00:00:00.000Z' }
    ])
    registerTestJobs(jobRuntime, { pipeline })

    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!({ sourceId: 'coindesk-rss' }, createContext('collect-run'))

    const enqueue = enqueueDefinition.mock.calls
      .map((call) => call[0] as { handlerId: string; payload: Record<string, unknown> })
      .find((call) => call.handlerId === INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB)
    expect(enqueue?.payload.firstCollection).toBeUndefined()
  })

  it('rejects forged retired stablecoin replay and archive jobs before services run', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) {
        handlers.set(handlerId, handler)
      },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const replayService = { replayWindow: vi.fn() }
    const archiveService = { compactSource: vi.fn() }

    registerTestJobs(jobRuntime, {
      pipeline: createPipelineStub(),
      replayService: replayService as never,
      archiveService: archiveService as never
    })

    const context = createContext('forged-run')
    await handlers.get(INTELLIGENCE_REPLAY_WINDOW_JOB)!({ sourceId: 'defillama-stablecoins' }, context)
    await handlers.get(INTELLIGENCE_ARCHIVE_COMPACTION_JOB)!({ sourceId: 'defillama-stablecoins' }, context)

    expect(replayService.replayWindow).not.toHaveBeenCalled()
    expect(archiveService.compactSource).not.toHaveBeenCalled()
  })

  it('routes the stablecoin collect job only to the special collector', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const pipeline = createPipelineStub()
    const refresh = vi.fn(async () => ({ state: 'updated' as const }))

    registerTestJobs(jobRuntime, { pipeline, capitalConditions: { refresh } })
    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!({ sourceId: 'defillama-stablecoins' }, createContext('capital-run'))

    expect(refresh).toHaveBeenCalledOnce()
    expect(pipeline.collectSource).not.toHaveBeenCalled()
  })

  it('logs the stablecoin refresh description injected by the owning capability', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const log = vi.fn(async () => undefined)
    const refreshed = { state: 'unavailable' as const }
    const refresh = vi.fn(async () => refreshed)
    const describeRefresh = vi.fn(() => ({ level: 'warn' as const, message: 'Stablecoin refresh: state=unavailable.' }))

    registerTestJobs(jobRuntime, {
      pipeline: createPipelineStub(),
      capitalConditions: { refresh, describeRefresh }
    })
    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!(
      { sourceId: 'defillama-stablecoins' },
      { ...createContext('capital-log-run'), log }
    )

    expect(refresh).toHaveBeenCalledOnce()
    expect(describeRefresh).toHaveBeenCalledWith(refreshed)
    const call = log.mock.calls
      .map((entry) => (entry as unknown[])[0] as { message?: string; level?: string })
      .find((entry) => String(entry.message).startsWith('Stablecoin refresh:'))
    expect(call).toEqual({ level: 'warn', message: 'Stablecoin refresh: state=unavailable.' })
  })

  it('says state=unknown instead of staying silent when no refresh describer is wired', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const log = vi.fn(async () => undefined)
    const refresh = vi.fn(async () => ({ state: 'unchanged' as const }))

    registerTestJobs(jobRuntime, { pipeline: createPipelineStub(), capitalConditions: { refresh } })
    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!(
      { sourceId: 'defillama-stablecoins' },
      { ...createContext('capital-log-failed'), log }
    )

    const call = log.mock.calls
      .map((entry) => (entry as unknown[])[0] as { message?: string; level?: string })
      .find((entry) => String(entry.message).startsWith('Stablecoin refresh:'))
    expect(call?.message).toBe('Stablecoin refresh: state=unknown.')
    // 没注入描述器是装配缺件，必须落 warn，不能把这一轮静默当正常。
    expect(call?.level).toBe('warn')
  })

  it('routes the enabled 0xRouter ETF collect job only to the current-state refresh', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const pipeline = createPipelineStub()
    const refresh = vi.fn(async () => ({ state: 'updated' as const }))

    registerTestJobs(jobRuntime, { pipeline, etfFlowHistory: { refresh } })
    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!({ sourceId: zeroXRouterSourcePolicy.sourceId }, createContext('etf-run'))

    expect(refresh).toHaveBeenCalledOnce()
    expect(pipeline.collectSource).not.toHaveBeenCalled()
  })

  it('routes Binance funding collect jobs only to funding history refresh', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const pipeline = createPipelineStub()
    const refresh = vi.fn(async () => ({ state: 'updated' as const }))

    registerTestJobs(jobRuntime, { pipeline, fundingRateHistory: { refresh } })
    await handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!({ sourceId: 'binance-futures-positioning' }, createContext('funding-run'))

    expect(refresh).toHaveBeenCalledOnce()
    expect(pipeline.collectSource).not.toHaveBeenCalled()
  })

  it('keeps ten years of stablecoin polling out of generic collection work', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const pipeline = createPipelineStub()
    const refresh = vi.fn(async () => ({ state: 'unchanged' as const }))

    registerTestJobs(jobRuntime, { pipeline, capitalConditions: { refresh } })
    const collect = handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!
    for (let day = 0; day < 365 * 10; day += 1) {
      await collect({ sourceId: 'defillama-stablecoins' }, createContext(`capital-${day}`))
    }

    expect(refresh).toHaveBeenCalledTimes(365 * 10)
    expect(pipeline.collectSource).not.toHaveBeenCalled()
    expect(pipeline.normalizeRawRecords).not.toHaveBeenCalled()
    expect(pipeline.assessChangedItems).not.toHaveBeenCalled()
    expect(pipeline.refreshSentimentAggregates).not.toHaveBeenCalled()
  })

  it('records what the translation batch concluded', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) {
        handlers.set(handlerId, handler)
      },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const result = vi.fn(async () => undefined)

    registerTestJobs(jobRuntime, {
      pipeline: createPipelineStub(),
      translationService: {
        translateItems: async () => ({
          processed: 2,
          failed: 1,
          counts: { total: 3, succeeded: 2, failed: 1, skipped: 0 },
          reasonCode: 'model.rate-limited'
        })
      }
    })
    const translate = handlers.get(INTELLIGENCE_TRANSLATE_ITEMS_JOB)!
    await translate({ itemIds: ['item-1'] }, createContext('run-1', { result }))

    expect(result).toHaveBeenCalledWith({
      counts: { total: 3, succeeded: 2, failed: 1, skipped: 0 },
      reasonCode: 'model.rate-limited'
    })
  })

  it('leaves the run without a conclusion when the batch could not be counted', async () => {
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler(handlerId: string, handler: JobHandler) {
        handlers.set(handlerId, handler)
      },
      enqueueDefinition: vi.fn()
    } as unknown as JobRuntime
    const result = vi.fn(async () => undefined)

    registerTestJobs(jobRuntime, {
      pipeline: createPipelineStub(),
      translationService: { translateItems: async () => ({ processed: 0, failed: 0 }) }
    })
    const translate = handlers.get(INTELLIGENCE_TRANSLATE_ITEMS_JOB)!
    await translate({ filters: { sourceIds: ['coindesk-rss'] } }, createContext('run-2', { result }))

    // No counts means the row reads as legacy, never as a batch that succeeded zero times.
    expect(result).not.toHaveBeenCalled()
  })
})

function registerTestJobs(jobRuntime: JobRuntime, deps: IntelligenceJobsDeps): void {
  registerIntelligenceJobs(jobRuntime, { sourceDefinitionOf: () => undefined, ...deps })
}

function createContext(jobRunId: string, extra?: { result?: JobContext['result'] }): JobContext {
  return {
    jobRunId,
    signal: new AbortController().signal,
    log: vi.fn(async () => undefined),
    progress: vi.fn(async () => undefined),
    ...(extra?.result ? { result: extra.result } : {})
  }
}

function createPipelineStub(): IntelligencePipeline {
  return {
    collectSource: vi.fn(async () => ({
      queuedJobs: [INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB],
      counts: { httpCalls: 1, fetchedBytes: 1024, parsed: 2, appended: 2, duplicates: 0 }
    })),
    normalizeRawRecords: vi.fn(async () => ({
      processedCount: 1,
      failedCount: 0,
      staleNewsCount: 0,
      staleReceivedCount: 0,
      queuedJobs: [INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB, INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB],
      newItemIds: ['item-1'],
      backfillItemIds: []
    })),
    assessChangedItems: vi.fn(async () => ({ assessmentCount: 1, failedCount: 0 })),
    retryItemAssessment: vi.fn(async () => ({ assessmentCount: 1, failedCount: 0 })),
    refreshSentimentAggregates: vi.fn(async () => ({ aggregateCount: 1 })),
    getHealth: vi.fn(),
    listItems: vi.fn(() => []),
    listClusters: vi.fn(() => []),
    listAssessments: vi.fn(() => []),
    listSentimentAggregates: vi.fn(() => []),
    listRevisions: vi.fn(() => []),
    listRawRecordSummaries: vi.fn(() => []),
    purgeDerivedForRawRecords: vi.fn(async () => ({
      removedItemIds: [], removedRevisions: 0, removedAssessments: 0, removedImpacts: 0, removedSignals: 0
    })),
    listMetricEvents: vi.fn(() => []),
    listImpacts: vi.fn(() => []),
    listRuntimeStates: vi.fn(() => []),
    listRuntimeStatesAsOf: vi.fn(() => []),
    reportConnectivityProbe: vi.fn()
  }
}
