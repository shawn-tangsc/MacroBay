import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { describe, expect, it, vi } from 'vitest'

import { createJobRuntime } from '@platform/jobs'
import type { JobHandler } from '@platform/jobs'

import type { IntelligenceItem } from '../schema/intelligenceRecord'
import { buildEvidenceFingerprint } from '../analysis/analysisHash'
import { INTELLIGENCE_EVENT_TOPICS } from '../schema/intelligenceEvents'
import {
  buildMarketAnalysisVerificationObservations,
  formatMarketAnalysisContextDiagnostic,
  registerMarketAnalysisRuntime
} from './registerMarketAnalysisRuntime'
import { INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB } from './intelligenceJobIds'
import { ANALYSIS_SESSION_SLOTS_JOB, DAILY_MACRO_ANALYSIS_JOB, FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, RUN_MARKET_ANALYSIS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB } from './marketAnalysisJobIds'

import { createInMemoryMarketAnalysisSettingsStorage, createMarketAnalysisSettingsStore } from '../application/marketAnalysisSettingsStore'
import { createMarketAnalysisSettingsService, type MarketAnalysisSettingsService } from '../application/marketAnalysisSettingsService'

/** 产品装配下开关打开就必然选好了模型：运行不许在「没有模型」时发调用。 */
function createRuntimeSettingsService(enabled = true): MarketAnalysisSettingsService {
  const now = () => '2026-09-28T00:00:00.000Z'
  return createMarketAnalysisSettingsService({
    store: createMarketAnalysisSettingsStore(
      createInMemoryMarketAnalysisSettingsStorage({
        enabled,
        providerId: enabled ? 'test-provider' : '',
        modelId: enabled ? 'test-model' : '',
        updatedAt: now()
      }),
      now
    ),
    now
  })
}

function item(overrides: Partial<IntelligenceItem> = {}): IntelligenceItem {
  return {
    itemId: 'item-1', primaryRawRecordId: 'raw-1', canonicalDedupeKey: 'dedupe-1', sourceId: 'news-source',
    eventType: 'news', title: '市场消息', sourceCategory: 'news', sourceTrust: 'high', detectedAt: '2026-09-28T00:00:00.000Z',
    timelineStatus: 'evaluated', normalizerVersion: 'v1', ...overrides
  }
}

describe('registerMarketAnalysisRuntime prediction observations', () => {
  it('prints a safe macro context diagnostic marker for manual verification', () => {
    const marker = formatMarketAnalysisContextDiagnostic({
      asOf: '2026-09-28T00:00:00.000Z', macroQueryState: 'available', macroEventCount: 2,
      macroFactCount: 10, macroEvidenceCount: 2, macroCaveats: ['macro-calendar-consensus-unavailable']
    })
    console.log(marker)
    expect(marker).toBe('{"marker":"MI_ANALYSIS_MACRO_CONTEXT","asOf":"2026-09-28T00:00:00.000Z","macroQueryState":"available","macroEventCount":2,"macroFactCount":10,"macroEvidenceCount":2,"macroCaveats":["macro-calendar-consensus-unavailable"]}')
    expect(marker).not.toMatch(/https?:\/\/|\/Users\/|api[_-]?key|token/i)
  })

  it('does not project high-trust news items into market observations', () => {
    expect(buildMarketAnalysisVerificationObservations('2026-09-28T00:01:00.000Z', [item()])).toEqual([])
  })

  it('projects funding deltas with a stable evidence reference and as-of boundary', () => {
    const asOf = '2026-09-28T08:01:00.000Z'
    const observations = buildMarketAnalysisVerificationObservations(asOf, [], {
      funding: {
        state: 'available',
        asOf,
        btc: [
          { observedAt: '2026-09-28T00:00:00.000Z', ratePercent: 0.01 },
          { observedAt: '2026-09-28T08:00:00.000Z', ratePercent: 0.05 },
          { observedAt: '2026-09-28T16:00:00.000Z', ratePercent: 0.09 }
        ],
        eth: []
      }
    })

    expect(observations).toEqual([
      {
        asset: 'BTC', interval: '8h', observedAt: '2026-09-28T08:00:00.000Z', comparable: true,
        evidenceRefId: 'mi-evidence-funding-BTC-2026-09-28T00:00:00.000Z-2026-09-28T08:00:00.000Z',
        fundingDeltaPctPoints: 0.04
      }
    ])
  })

  it('projects only complete historical cross-asset returns and relative returns', () => {
    const asOf = '2026-09-28T08:01:00.000Z'
    const observations = buildMarketAnalysisVerificationObservations(asOf, [], {
      crossAsset: {
        query: (input) => {
          if (input.range === '1h') return crossAssetSnapshot(asOf, '1h', 0.5)
          if (input.range === '24h') return crossAssetSnapshot(asOf, '24h', 2)
          return crossAssetSnapshot(asOf, '7d', 4)
        }
      }
    })

    expect(observations).toEqual(expect.arrayContaining([
      expect.objectContaining({ asset: 'BTC', horizon: '15m', priceReturnPct: 0.5, comparable: true }),
      expect.objectContaining({ asset: 'BTC', horizon: '2h', priceReturnPct: 2, comparable: true }),
      expect.objectContaining({ asset: 'BTC', horizon: '24h', priceReturnPct: 3, comparable: true }),
      expect.objectContaining({ asset: 'BTC', horizon: '3d', priceReturnPct: 4, comparable: true }),
      expect.objectContaining({ asset: 'BTC', relativeToAsset: 'ETH', horizon: '2h', relativeReturnPct: 1.25, comparable: true })
    ]))
    expect(observations.every((observation) => observation.observedAt <= asOf && observation.evidenceRefId)).toBe(true)
  })
})

  it('queues a controlled first analysis for an eligible stored item', async () => {
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-request-`)
    const classifiedItem = item({
      itemId: 'item-request-first-analysis', sourceId: 'alternative-fear-greed',
      publishedAt: '2026-09-28T00:00:00.000Z', detectedAt: '2026-09-28T00:00:00.000Z', severityHint: 'info',
      processingLabelsJson: JSON.stringify({ dataDomain: 'macro', relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    })
    const enqueueDefinition = vi.fn(async (definition) => ({ id: definition.id }))
    const jobRuntime = {
      registerHandler: vi.fn(),
      enqueueDefinition,
      listRuns: () => [],
      waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId }))
    } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [classifiedItem], listRevisions: () => [] } as never,
      publicQueryService: {} as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory,
      now: () => '2026-09-28T00:01:00.000Z'
    })
    try {
      await expect(runtime.requestInitialAnalysis(classifiedItem.itemId, undefined, 'initial', 'manual')).resolves.toEqual({
        itemId: classifiedItem.itemId,
        queued: true
      })
      expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
        handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
        payload: expect.objectContaining({ analysisPhase: 'initial', triggerKey: 'manual.initial' }),
        trigger: { kind: 'manual' }
      }))
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('leaves the startup decision to the session slot job instead of spending a run itself', async () => {
    // The 6-hour startup catch-up used to live here. It asked "is the newest conclusion old", which
    // produced an unattributed refresh; the slot job now asks "which opens are unserved", so recovery
    // must not spend a model call of its own.
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-startup-slots-`)
    const classifiedItem = item({
      itemId: 'item-startup-slots', sourceId: 'alternative-fear-greed',
      publishedAt: '2026-10-01T00:00:00.000Z', detectedAt: '2026-10-01T00:00:00.000Z', severityHint: 'info',
      processingLabelsJson: JSON.stringify({ dataDomain: 'sentiment', relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    })
    const enqueueDefinition = vi.fn(async (definition) => ({ id: definition.id }))
    const enqueueStartup = vi.fn(async (definitionId: string) => ({ id: definitionId }))
    const jobRuntime = {
      registerHandler: vi.fn(), enqueueDefinition, enqueueStartup,
      listRuns: () => [], waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } })
    } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [classifiedItem], listRevisions: () => [] } as never,
      publicQueryService: {} as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory,
      now: () => '2026-10-08T14:00:00.000Z'
    })
    try {
      await runtime.startRecovery()
      expect(enqueueStartup).toHaveBeenCalledWith(RECOVER_MARKET_ANALYSIS_RUNS_JOB)
      expect(enqueueDefinition).not.toHaveBeenCalled()
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('catches up the oldest unserved open when the slot job runs', async () => {
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-slot-catch-up-`)
    const classifiedItem = item({
      itemId: 'item-slot-catch-up', sourceId: 'alternative-fear-greed',
      publishedAt: '2026-10-01T00:00:00.000Z', detectedAt: '2026-10-01T00:00:00.000Z', severityHint: 'info',
      processingLabelsJson: JSON.stringify({ dataDomain: 'sentiment', relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    })
    const enqueueDefinition = vi.fn(async (definition) => ({ id: definition.id }))
    const registerHandler = vi.fn()
    const jobRuntime = {
      registerHandler, enqueueDefinition,
      listRuns: () => [], waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId }))
    } as never
    // 09:00 local with nothing ever analysed: the 08:00 Asian open is the newest one that passed, and
    // the run that follows must be attributed to that open rather than to a generic clock.
    const now = new Date(2026, 9, 8, 9, 0, 0).toISOString()
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime, pipeline: { listItems: () => [classifiedItem], listRevisions: () => [] } as never,
      publicQueryService: {} as never, structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory, now: () => now,
      // 开盘按读者时区换算；这条用例用本机墙上时间写的 now，所以读者时区与 suite 一致。
      timeZone: () => 'Asia/Shanghai'
    })
    try {
      const handler = registerHandler.mock.calls.find(([id]) => id === ANALYSIS_SESSION_SLOTS_JOB)?.[1] as
        ((payload: unknown, context: never) => Promise<void>) | undefined
      expect(handler).toBeDefined()
      await handler!({}, { log: vi.fn(async () => undefined) } as never)
      expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
        handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
        payload: expect.objectContaining({ analysisPhase: 'correction', triggerKey: 'schedule.asia.open' })
      }))
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('dispatches a queued analysis run that no job ever claimed, and skips one with a live job', async () => {
    // Reproduces the observed orphan: the recovery pass wrote a `queued` row and stopped, so
    // no `runMarketAnalysis` job existed and the run could never leave `queued`.
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-recovery-`)
    const asOf = '2026-09-28T00:01:00.000Z'
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (definition) => ({ id: definition.id }))
    let liveJobs: readonly unknown[] = []
    const jobRuntime = {
      registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler),
      enqueueDefinition,
      listRuns: () => liveJobs,
      waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId }))
    } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      publicQueryService: {} as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory,
      now: () => asOf
    })
    try {
      const eventGroup = {
        id: 'mi-eg-orphan', schemaVersion: 1 as const, status: 'open' as const, groupType: 'macro' as const, mergeKey: 'macro|orphan',
        firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-28T02:00:00.000Z', eventRefs: ['item-1'],
        triggerCount: 0, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
      }
      const snapshot = {
        id: 'mi-es-orphan', schemaVersion: 1 as const, eventGroupId: eventGroup.id, asOf, dataCutoff: asOf,
        profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
        sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const
      }
      runtime.repository.appendEventGroup(eventGroup)
      const { buildAnalysisSnapshotHash: hash } = await import('../analysis/analysisHash')
      const { createAnalysisRunService: createRuns } = await import('../analysis/analysisRunService')
      const snapshotHash = hash(snapshot)
      runtime.repository.appendSnapshot({ ...snapshot, snapshotHash })
      createRuns({ repository: runtime.repository, now: () => asOf, idFactory: () => 'mi-ar-orphan' })
        .enqueue({ analysisKind: 'market', eventGroupId: eventGroup.id, snapshotId: snapshot.id, snapshotHash, analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed' })
      const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
      const dispatched = () => enqueueDefinition.mock.calls.map(([definition]) => definition).filter(definition => definition.handlerId === RUN_MARKET_ANALYSIS_JOB)
      await handlers.get(RECOVER_MARKET_ANALYSIS_RUNS_JOB)!({}, context)
      expect(dispatched()).toHaveLength(1)
      expect(dispatched()[0]).toEqual(expect.objectContaining({
        handlerId: RUN_MARKET_ANALYSIS_JOB, payload: { analysisRunId: 'mi-ar-orphan' }, concurrencyKey: 'eventGroup:mi-eg-orphan'
      }))
      // The run is still `queued` because no job actually ran; the live job must not be duplicated.
      liveJobs = [{ payload: { analysisRunId: 'mi-ar-orphan' }, handlerId: RUN_MARKET_ANALYSIS_JOB, status: 'queued' }]
      await handlers.get(RECOVER_MARKET_ANALYSIS_RUNS_JOB)!({}, context)
      expect(dispatched()).toHaveLength(1)
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('refuses a manual request with provider-not-ready when the model wiring is missing, and says so', async () => {
    // 三道门（编排器解析 / 补排入队 / 手动请求）靠同一份接线。缺装配时不许静默退回旧行为：
    // 既要留下标记，也要让请求落「还没有可用的模型」，而不是照常入队然后 401。
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-request-no-wiring-`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const enqueueDefinition = vi.fn(async (definition: { id: string }) => ({ id: definition.id }))
    try {
      const jobRuntime = { registerHandler: vi.fn(), enqueueDefinition, listRuns: () => [], waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }) } as never
      const runtime = registerMarketAnalysisRuntime({
        jobRuntime,
        pipeline: { listItems: () => [], listRevisions: () => [] } as never,
        publicQueryService: {} as never, structuredModelInvocation: { invoke: vi.fn() } as never,
        dataDir: directory, now: () => '2026-09-28T00:01:00.000Z'
      })
      expect(warn.mock.calls.map(args => String(args[0])).join('\n')).toContain('MI_ANALYSIS_MODEL_WIRING_MISSING')
      await expect(runtime.requestInitialAnalysis(undefined, undefined, 'initial', 'manual')).rejects.toThrow('analysis-provider-not-ready')
      expect(enqueueDefinition).not.toHaveBeenCalled()
      runtime.dispose()
    } finally {
      warn.mockRestore()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('reuses an existing event group for a stored item instead of inserting a duplicate', async () => {
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-request-existing-`)
    const classifiedItem = item({
      itemId: 'item-request-existing', sourceId: 'alternative-fear-greed', publishedAt: '2026-09-28T00:00:00.000Z',
      processingLabelsJson: JSON.stringify({ relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    })
    const enqueueDefinition = vi.fn(async (definition) => ({ id: definition.id }))
    const jobRuntime = { registerHandler: vi.fn(), enqueueDefinition, listRuns: () => [], waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }) } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [classifiedItem], listRevisions: () => [] } as never,
      publicQueryService: {} as never, structuredModelInvocation: { invoke: vi.fn() } as never, settingsService: createRuntimeSettingsService(), dataDir: directory,
      now: () => '2026-09-28T00:01:00.000Z'
    })
    const existing = runtime.repository.listEventGroups()[0]
    try {
      // Seed the same group through the repository's actual event-group contract.
      runtime.repository.appendEventGroup({ id: 'mi-eg-existing', schemaVersion: 1, status: 'open', groupType: 'sentiment', mergeKey: 'sentiment|official|sentiment|市场消息|1', firstObservedAt: classifiedItem.detectedAt, lastObservedAt: classifiedItem.detectedAt, reviewDeadlineAt: '2026-09-28T02:00:00.000Z', eventRefs: [classifiedItem.itemId], triggerCount: 0, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: '2026-09-28T00:01:00.000Z', updatedAt: '2026-09-28T00:01:00.000Z' })
      await expect(runtime.requestInitialAnalysis(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: classifiedItem.itemId, queued: true })
      expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({ handlerId: 'market-intelligence.freezeMarketAnalysisSnapshot', payload: expect.objectContaining({ eventGroupId: 'mi-eg-existing', analysisPhase: 'initial' }) }))
      expect(existing).toBeUndefined()
      const snapshot = { id: 'mi-es-retry', schemaVersion: 1 as const, eventGroupId: 'mi-eg-existing', asOf: '2026-09-28T00:01:00.000Z', dataCutoff: '2026-09-28T00:01:00.000Z', profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: '2026-09-28T00:01:00.000Z', policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const }
      const { buildAnalysisSnapshotHash } = await import('../analysis/analysisHash')
      const { createAnalysisRunService } = await import('../analysis/analysisRunService')
      const snapshotHash = buildAnalysisSnapshotHash(snapshot)
      runtime.repository.appendSnapshot({ ...snapshot, snapshotHash })
      createAnalysisRunService({ repository: runtime.repository, now: () => snapshot.asOf, idFactory: () => 'mi-ar-retry' }).enqueue({ analysisKind: 'market', eventGroupId: 'mi-eg-existing', snapshotId: snapshot.id, snapshotHash, analysisPhase: 'initial', triggerKey: 'manual.initial' })
      // The queued run is the answer, not a refusal: one freeze job for the group, still.
      const freezesSoFar = enqueueDefinition.mock.calls.filter(([definition]) => definition.handlerId === 'market-intelligence.freezeMarketAnalysisSnapshot').length
      await expect(runtime.requestInitialAnalysis(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: classifiedItem.itemId, queued: true })
      expect(enqueueDefinition.mock.calls.filter(([definition]) => definition.handlerId === 'market-intelligence.freezeMarketAnalysisSnapshot')).toHaveLength(freezesSoFar)
      runtime.repository.updateRunStatus({ id: 'mi-ar-retry', status: 'failed', failureCode: 'analysis-provider-error' })
      await expect(runtime.requestInitialAnalysis(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: classifiedItem.itemId, queued: true })
    } finally { runtime.dispose(); await rm(directory, { recursive: true, force: true }) }
  })

  it('rejects a context-only stored item instead of sending it to analysis', async () => {
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-request-reject-`)
    const contextOnlyItem = item({
      itemId: 'item-request-context-only', sourceId: 'alternative-fear-greed',
      publishedAt: '2026-09-28T00:00:00.000Z', severityHint: 'info',
      processingLabelsJson: JSON.stringify({ dataDomain: 'sentiment', relevanceOutcome: 'context-only', sentimentEligible: false })
    })
    const jobRuntime = { registerHandler: vi.fn() } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [contextOnlyItem], listRevisions: () => [] } as never,
      publicQueryService: {} as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory,
      now: () => '2026-09-28T00:01:00.000Z'
    })
    try {
      await expect(runtime.requestInitialAnalysis(contextOnlyItem.itemId, undefined, 'initial', 'manual')).rejects.toThrow('analysis-not-eligible')
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('arms and disarms the analysis schedules with the switch, and refuses to start while it is off', async () => {
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-settings-gate-`)
    const asOf = '2026-09-28T00:01:00.000Z'
    const classifiedItem = item({
      itemId: 'item-settings-gate', sourceId: 'alternative-fear-greed',
      publishedAt: '2026-09-28T00:00:00.000Z', detectedAt: '2026-09-28T00:00:00.000Z', severityHint: 'info',
      processingLabelsJson: JSON.stringify({ dataDomain: 'sentiment', relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    })
    const scheduled: string[] = []
    const removed: string[] = []
    const enqueueDefinition = vi.fn(async (definition: { id: string }) => ({ id: definition.id }))
    const jobRuntime = {
      registerHandler: vi.fn(), enqueueDefinition,
      listRuns: () => [], waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      setSchedule: (definition: { id: string }) => scheduled.push(definition.id),
      removeSchedule: (definitionId: string) => removed.push(definitionId)
    } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime, pipeline: { listItems: () => [classifiedItem], listRevisions: () => [] } as never,
      publicQueryService: {} as never, structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(false), dataDir: directory, now: () => asOf
    })
    try {
      // Off means off: nothing is armed and no work is created, so a stored "off" cannot spend a
      // request on the next tick. (The startup sync reads the stored settings, so wait for it.)
      // Six: the five originally here plus DAILY_MACRO_ANALYSIS_JOB (the 22:15Z daily fallback,
      // registered in registerMarketAnalysisJobs.ts), which is armed and disarmed with the switch too.
      await vi.waitFor(() => expect(removed).toHaveLength(6))
      expect(scheduled).toEqual([])
      // A stored "off" also clears anything an earlier process left armed.
      expect(removed).toEqual([VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB, DAILY_MACRO_ANALYSIS_JOB])
      await expect(runtime.requestInitialAnalysis(classifiedItem.itemId, undefined, 'initial', 'manual'))
        .rejects.toThrow('analysis-not-enabled')
      expect(enqueueDefinition).not.toHaveBeenCalled()

      await runtime.updateSettings({ enabled: true, providerId: 'provider-1', modelId: 'model-1' })
      expect(scheduled).toEqual([VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB, DAILY_MACRO_ANALYSIS_JOB])

      removed.length = 0
      await runtime.updateSettings({ enabled: false })
      expect(removed).toEqual([VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB, DAILY_MACRO_ANALYSIS_JOB])
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })


function validModelOutput(factId: string, evidenceRefId: string) {
  return {
    conclusion: {
      direction: 'range',
      summary: '情绪指标出现极端读数，需结合其他域观察。',
      change: '恐惧与贪婪指数升至 80。',
      causalChain: '情绪极端 → 风险偏好可能反转 → 方向待确认。',
      conditions: ['其他域数据不冲突。'],
      macro: null,
      evidenceStrength: null,
      dataGaps: ['其他域数据未提供。']
    },
    knownFacts: [{ factId, statement: '情绪指标已记录。', evidenceRefIds: [evidenceRefId] }],
    transmissionHypotheses: [{ statement: '风险偏好可能影响短期波动。', evidenceRefIds: [evidenceRefId] }],
    marketReaction: [],
    supportingEvidence: [{ statement: '数据来自已记录的情绪指标。', evidenceRefId }],
    counterEvidence: [],
    scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '维持观察', conditions: ['后续数据保持可比'], invalidation: { kind: 'fact', factId, relation: 'below', statement: '出现相反事实' }, status: 'pending' }],
    directions: [
      { horizon: 'short', direction: 'bullish', rationale: '短期资金流转正。', confidence: 'medium', evidenceRefIds: [evidenceRefId] },
      { horizon: 'medium', direction: 'range', rationale: '中期缺少方向性资金。', confidence: 'low', evidenceRefIds: [evidenceRefId] },
      { horizon: 'long', direction: 'undecided', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: [evidenceRefId] }
    ],
    nextCatalysts: [{ statement: '关注下一次情绪指标更新。', evidenceRefIds: [evidenceRefId] }],
    dataCaveats: ['其他域数据未提供。'],
    evidenceRefs: [evidenceRefId]
  }
}

/** The six-window closed-return ladder the snapshot publishes, with the 24h value under test. */
const closedReturns = (fiveMinute: number, oneHour: number, oneDay: number) => ({
  '5m': { state: 'available' as const, value: fiveMinute }, '15m': { state: 'available' as const, value: fiveMinute * 2 },
  '1h': { state: 'available' as const, value: oneHour }, '4h': { state: 'available' as const, value: oneHour * 2 },
  '24h': { state: 'available' as const, value: oneDay }, '7d': { state: 'available' as const, value: oneDay * 2 }
})

function crossAssetSnapshot(asOf: string, range: '1h' | '24h' | '7d', btcReturn: number) {
  const analysisEnd = '2026-09-28T08:00:00.000Z'
  const start = range === '1h' ? '2026-09-28T07:00:00.000Z' : range === '24h' ? '2026-09-27T08:00:00.000Z' : '2026-09-21T08:00:00.000Z'
  const stepMs = range === '7d' ? 3_600_000 : 300_000
  const count = range === '1h' ? 13 : range === '24h' ? 289 : 169
  const curve = Array.from({ length: count }, (_, index) => ({
    at: new Date(Date.parse(start) + index * stepMs).toISOString(),
    returnPercent: index === count - 1 ? btcReturn : index === count - 4 && range === '1h' ? 0 : index === count - 25 && range === '24h' ? 0 : index === count - 73 && range === '7d' ? 0 : index * 0.01
  }))
  return {
    schemaVersion: 1 as const,
    mode: 'historical' as const,
    servedAt: asOf,
    asOf,
    range,
    analysisEnd,
    windowStart: start,
    indexSource: 'real' as const,
    historyCoverage: {
      index: { count, expectedCount: count, complete: true },
      btc: { count, expectedCount: count, complete: true },
      eth: { count, expectedCount: count, complete: true }
    },
    curves: { index: curve, btc: curve, eth: curve.map((point, index) => ({ ...point, returnPercent: point.returnPercent === null ? null : point.returnPercent - (index === count - 1 ? 1.25 : 0) })) },
    closedReturns: {
      index: closedReturns(0.1, 1, 2),
      btc: closedReturns(0.2, 1.5, 3),
      eth: closedReturns(0.1, 0.5, 2)
    },
    correlations: { indexBtc: { state: 'unavailable' as const, reason: 'insufficient' as const, sampleCount: 0, expectedCount: 288 }, indexEth: { state: 'unavailable' as const, reason: 'insufficient' as const, sampleCount: 0, expectedCount: 288 } },
    relativeReturns: { btcMinusIndex: { state: 'available' as const, value: 0.5 }, ethMinusBtc: { state: 'available' as const, value: -1 } },
  }
}

/**
 * 按条解读跑一次真装配：写端点 → 建组 → 冻结 → 快照。
 *
 * 参数是「这条新闻在情报侧的身份」（来源 + 数据域），因为线上那次报错正好出在这两个字段上：
 * 数据域登记成 `crypto-market` 时，旧代码判不出分析域，组根本建不出来，界面只能报「内部状态对不上」。
 */
async function runNewsInterpretation(
  identity: Readonly<{ itemId: string; sourceId: string; dataDomain: string }>,
  options: Readonly<{ asOf?: string; detectedAt?: string }> = {}
) {
  const directory = await mkdtemp(`${tmpdir()}/mi-analysis-news-e2e-`)
  const asOf = options.asOf ?? '2026-11-16T12:08:39.563Z'
  // 条目什么时候「对读口可见」由 `detectedAt` 表达；发布比它早一分钟。
  const detectedAt = options.detectedAt ?? '2026-11-16T11:40:00.000Z'
  const publishedAt = new Date(Date.parse(detectedAt) - 60_000).toISOString()
  const handlers = new Map<string, JobHandler>()
  const enqueueDefinition = vi.fn(async (definition: { id: string; handlerId?: string; payload?: unknown }) => {
    // 真的跑一次冻结，而不是假装排上了：这是「快照里有没有指针」的唯一判据。
    if (definition.handlerId === FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB) {
      await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!(
        definition.payload,
        { jobRunId: 'e2e-freeze', signal: new AbortController().signal, log: async () => undefined, progress: async () => undefined }
      )
    }
    return { id: definition.id }
  })
  const jobRuntime = {
    registerHandler: (id: string, handler: JobHandler) => { handlers.set(id, handler) },
    enqueueDefinition,
    waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed', result: { analysisRunId: 'mi-ar-e2e' } } }),
    listRuns: () => [], enqueueStartup: vi.fn(async (id: string) => ({ id }))
  } as never
  const newsItem = item({
    itemId: identity.itemId, sourceId: identity.sourceId,
    title: 'Singapore, Germany test cross-border payments to reduce settlement risk',
    summary: 'The two central banks trialled tokenised settlement.', publishedAt, detectedAt,
    processingLabelsJson: JSON.stringify({ dataDomain: identity.dataDomain, relevanceOutcome: 'full-intelligence', sentimentEligible: true })
  })
  // 读口按**调用方问的那个 asOf** 过滤可见性：这一刻还看不到的条目不会出现在 evidenceRefs 里。
  // 假读口要是无条件给，就测不到「冻结拿了个早于新闻的时刻」那一类失败。
  const evidence = (askedAt: string) => {
    const ref = {
      evidenceRefId: `news:${identity.itemId}`, itemId: identity.itemId, sourceId: identity.sourceId,
      occurredAt: publishedAt, publishedAt, detectedAt, computedAt: null,
      visibleAt: detectedAt, excerptHash: 'c'.repeat(64)
    }
    const visible = Date.parse(askedAt) >= Date.parse(detectedAt)
    return { state: 'available', evidenceRefs: visible ? [ref] : [], data: { evidenceRef: ref, title: newsItem.title, excerpt: 'body', sourceUrl: newsItem.url } }
  }
  const now = () => asOf
  const settings = createMarketAnalysisSettingsService({
    store: createMarketAnalysisSettingsStore(
      createInMemoryMarketAnalysisSettingsStorage({ enabled: true, providerId: 'provider-1', modelId: 'model-1', updatedAt: asOf }),
      () => asOf
    ),
    now: () => asOf
  })
  const runtime = registerMarketAnalysisRuntime({
    jobRuntime,
    pipeline: { listItems: () => [newsItem], listRevisions: () => [] } as never,
    publicQueryService: { getEvidenceExcerpt: async (query: Readonly<{ asOf?: string }>) => evidence(query.asOf ?? asOf) } as never,
    latestNewsSentiment: () => ({
      itemId: identity.itemId, sourceId: identity.sourceId, publishedAt, scoredAt: '2026-11-16T11:45:00.000Z',
      polarity: 'bearish', strength: 3, confidence: 80, symbols: ['BTC'], reasonCode: 'cross-border-settlement',
      evidenceQuote: 'cross-border payments settlement risk', engine: 'model', caveats: []
    }) as never,
    structuredModelInvocation: { invoke: vi.fn() } as never,
    settingsService: settings, dataDir: directory, now
  })
  const dispose = async () => { runtime.dispose(); await rm(directory, { recursive: true, force: true }) }
  try {
    const result = await runtime.requestNewsInterpretation(identity.itemId)
    const group = runtime.repository.listEventGroups().find(candidate => candidate.eventRefs.includes(identity.itemId))
    return {
      result,
      group,
      snapshot: group ? runtime.repository.listSnapshots(group.id).at(-1) : undefined,
      lastRun: runtime.repository.listRuns().at(-1),
      dispose
    }
  } catch (error) {
    await dispose()
    throw error
  }
}

describe('news interpretation end to end (R37 acceptance)', () => {
  it('a queued per-item reading freezes a snapshot whose trigger points at that item', async () => {
    // 线上那次：运行成功、快照里没有那条新闻、指针 NULL，读者拿到一篇市场综述。这条用例钉的就是
    // 那一段：写端点 → 冻结载荷 → 快照 trigger + triggered-news 事实。
    const e2e = await runNewsInterpretation({ itemId: 'news-e2e-1', sourceId: 'coindesk-rss', dataDomain: 'sentiment' })
    try {
      expect(e2e.result).toMatchObject({ state: 'queued', itemId: 'news-e2e-1' })
      // 判据一：指针非空且 itemId 等于入参。
      expect(e2e.snapshot?.trigger).toMatchObject({ source: 'intelligence-item', itemId: 'news-e2e-1' })
      // 判据二：那条新闻以 triggered-news:<itemId> 进了 facts，模型读得到。
      expect(e2e.snapshot?.facts.some(fact => fact.factId === 'triggered-news:news-e2e-1' && fact.metric === 'news-sentiment')).toBe(true)
      // 判据三：指针可解析，所以焦点不是「不适用」——结论才有机会被要求引用它。
      expect(e2e.lastRun?.validationMode).not.toBe('not-applicable:no-change')
    } finally { await e2e.dispose() }
  })

  it('冻结用的 asOf 不会被信号带到条目可见之前：抬到可见之后，运行不再判永久失败', async () => {
    // 2026-12-07 真库那两条 `signal-freeze-job-failed-permanent`：账本 observedAt 是 02:09:32，
    // 条目 detectedAt 是 02:10:25——信号时刻来自判定，比条目落库还早，`visibleAt <= asOf` 必然不过。
    // 这条用例从写端点一路走到真冻结：抬升删掉，这里立刻回到「建不出证据」。
    const itemId = 'item-binance-square-news:396159281387645'
    const e2e = await runNewsInterpretation(
      { itemId, sourceId: 'binance-square-news', dataDomain: 'crypto-market' },
      { asOf: '2026-12-07T02:09:32.000Z', detectedAt: '2026-12-07T02:10:25.000Z' }
    )
    try {
      expect(e2e.result).toMatchObject({ state: 'queued', itemId })
      // 快照自己的 asOf 就是抬过之后的那个时刻——不是「判据过了但快照还写着过去」。
      expect(e2e.snapshot?.asOf).toBe('2026-12-07T02:10:25.000Z')
      expect(e2e.snapshot?.trigger).toMatchObject({ source: 'intelligence-item', itemId })
    } finally { await e2e.dispose() }
  })

  it('建组不靠数据域猜：币安广场这条（数据域 crypto-market）也能建出 sentiment 组并排到 news.manual', async () => {
    // 用户 2026-12-02 右键「AI 分析」从来没成功过：源目录把这条新闻的数据域登记成 `crypto-market`，
    // 不在五个分析域里，`resolveItemDomain` 只能拒绝 → `ensureGroup` 返回 undefined →
    // 界面报「这条的内部状态对不上」。这条用例钉在**真装配**上：不 mock `ensureGroup`。
    const itemId = 'item-binance-square-news:394501017809241'
    const e2e = await runNewsInterpretation({ itemId, sourceId: 'binance-square-news', dataDomain: 'crypto-market' })
    try {
      // 不再是 `failed` + `analysis-event-group-not-found`。
      expect(e2e.result).toMatchObject({ state: 'queued', itemId })
      // 组必须是消息面组：域选错会被 `interpretationKindForGroup` 判成 market 线，整条解读换个产品走。
      expect(e2e.group).toMatchObject({ groupType: 'sentiment' })
      expect(e2e.group?.eventRefs).toContain(itemId)
      // 排的是按条解读那条线自己的触发键，不占自动额度。
      expect(e2e.lastRun?.triggerKey).toBe('news.manual')
      expect(e2e.snapshot?.trigger).toMatchObject({ source: 'intelligence-item', itemId })
    } finally { await e2e.dispose() }
  })
})

describe('market analysis runtime sentiment wiring', () => {
  it('freezes the sentiment it read as citable facts before dispatching the run', async () => {
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-sentiment-`)
    const asOf = '2026-09-28T00:01:00.000Z'
    const publishedAt = '2026-09-28T00:00:30.000Z'
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (definition: { id: string }) => ({ id: definition.id }))
    const jobRuntime = {
      registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler),
      enqueueDefinition,
      listRuns: () => [],
      enqueueStartup: vi.fn(async (id: string) => ({ id }))
    } as never
    const evidence = (itemId: string) => {
      const ref = {
        evidenceRefId: `ev-${itemId}`, itemId, sourceId: 'coindesk-rss', sourceLabel: 'CoinDesk RSS',
        occurredAt: publishedAt, publishedAt, detectedAt: publishedAt, computedAt: null,
        visibleAt: publishedAt, excerptHash: 'a'.repeat(64)
      }
      return { state: 'available', evidenceRefs: [ref], data: { evidenceRef: ref, title: 'title', excerpt: `excerpt ${itemId}` } }
    }
    const news = {
      itemId: 'news-1', title: 'Exchange outage', displayTitle: '交易所故障', sourceId: 'coindesk-rss', sourceName: 'CoinDesk RSS',
      publishedAt, scoredAt: '2026-09-28T00:00:40.000Z', polarity: 'bearish' as const,
      strength: 4, confidence: 80, symbols: ['BTC'] as const
    }
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      publicQueryService: { getEvidenceExcerpt: async (input: { itemId: string }) => evidence(input.itemId) } as never,
      newsSentimentQuery: { query: async () => ({ state: 'available' as const, asOf, generatedAt: asOf, window: '1h' as const, items: [news], caveats: [] }) } as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(),
      dataDir: directory,
      now: () => asOf
    })
    try {
      const group = {
        id: 'mi-eg-news', schemaVersion: 1 as const, status: 'open' as const, groupType: 'sentiment' as const,
        mergeKey: 'sentiment|news', firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-28T02:00:00.000Z',
        eventRefs: ['anchor-item'], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
        supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
      }
      runtime.repository.appendEventGroup(group)
      // The repository does not persist the derived change record, so capture the frozen value.
      const appendSnapshot = vi.spyOn(runtime.repository, 'appendSnapshot')
      const context = { jobRunId: 'sentiment-wiring', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }

      await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!(
        { eventGroupId: group.id, triggerKey: 'manual.refresh', analysisPhase: 'correction', asOf }, context)

      const [snapshot] = runtime.repository.listSnapshots(group.id)
      expect(snapshot).toBeDefined()
      const fact = snapshot!.facts.find(candidate => candidate.metric === 'news-sentiment')
      // The whole path is exercised: the runtime's query dependency, the evidence reader, the
      // window filter, the fact relabelling and the frozen snapshot.
      expect(fact).toMatchObject({ domain: 'sentiment', subject: 'BTC', comparability: 'not-comparable', evidenceRefId: 'ev-news-1' })
      expect(String(fact!.value)).toContain('bearish')
      expect(snapshot!.evidenceRefs.some(ref => ref.evidenceRefId === 'ev-news-1')).toBe(true)
      // The rotation is not a market change, even end to end.
      const frozen = appendSnapshot.mock.calls[0]![0]
      // The run records the change it measured; without one this case could not say anything about it.
      if (!frozen.change) throw new Error('the frozen run must carry the change it measured')
      expect(frozen.change.facts.some(candidate => candidate.metric === 'news-sentiment')).toBe(false)
      expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({ handlerId: RUN_MARKET_ANALYSIS_JOB }))
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('pins the triggering news into the snapshot with a pointer, and fails closed when it cannot', async () => {
    // R37 §1/§2.3：新闻触发的首跑，`change` 永远为空（新闻不进变化记录），只能靠指针回答「读哪条」。
    const directory = await mkdtemp(`${tmpdir()}/mi-analysis-trigger-pointer-`)
    const asOf = '2026-11-16T09:07:42.000Z'
    const publishedAt = '2026-11-16T08:46:00.000Z'
    const handlers = new Map<string, JobHandler>()
    const jobRuntime = {
      registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler),
      enqueueDefinition: vi.fn(async (definition: { id: string }) => ({ id: definition.id })),
      listRuns: () => [],
      enqueueStartup: vi.fn(async (id: string) => ({ id }))
    } as never
    const triggerItem = item({
      itemId: 'news-trigger-1', sourceId: 'coindesk-rss', title: 'JPMorgan and DBS complete cross-border payment trial',
      summary: 'The banks said the pilot has no direct market impact.', publishedAt, detectedAt: publishedAt,
      processingLabelsJson: JSON.stringify({ dataDomain: 'sentiment', relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    })
    const verdict = {
      itemId: 'news-trigger-1', sourceId: 'coindesk-rss', publishedAt, scoredAt: '2026-11-16T09:07:50.718Z',
      polarity: 'bearish' as const, strength: 3, confidence: 80, symbols: ['BTC'] as const,
      reasonCode: 'etf-outflow', evidenceQuote: 'cross-border payment pilot with no direct crypto impact',
      engine: 'model' as const, caveats: []
    }
    const evidence = () => {
      const ref = {
        evidenceRefId: 'news:news-trigger-1', itemId: 'news-trigger-1', sourceId: 'coindesk-rss',
        occurredAt: publishedAt, publishedAt, detectedAt: publishedAt, computedAt: null,
        visibleAt: publishedAt, excerptHash: 'b'.repeat(64)
      }
      return { state: 'available', evidenceRefs: [ref], data: { evidenceRef: ref, title: triggerItem.title, excerpt: 'body', sourceUrl: triggerItem.url } }
    }
    const build = (query: unknown) => registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [triggerItem], listRevisions: () => [] } as never,
      publicQueryService: { getEvidenceExcerpt: query } as never,
      latestNewsSentiment: () => verdict as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory, now: () => asOf
    })
    const context = { jobRunId: 'trigger-pointer', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    const group = {
      id: 'mi-eg-trigger', schemaVersion: 1 as const, status: 'open' as const, groupType: 'sentiment' as const,
      mergeKey: 'sentiment|news-trigger-1', firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-11-16T11:07:42.000Z',
      eventRefs: ['news-trigger-1'], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
      supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
    }
    const runtime = build(async () => evidence())
    try {
      runtime.repository.appendEventGroup(group)
      await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!(
        { eventGroupId: group.id, triggerKey: 'manual.refresh', analysisPhase: 'correction', asOf, triggeredItemId: 'news-trigger-1', analysisKind: 'news' }, context)
      const [snapshot] = runtime.repository.listSnapshots(group.id)
      expect(snapshot!.trigger).toEqual({ source: 'intelligence-item', itemId: 'news-trigger-1', factId: 'triggered-news:news-trigger-1', evidenceRefId: 'news:news-trigger-1' })
      const fact = snapshot!.facts.find(candidate => candidate.factId === 'triggered-news:news-trigger-1')!
      expect(fact).toMatchObject({ metric: 'news-sentiment', domain: 'sentiment', subject: 'BTC', evidenceRefId: 'news:news-trigger-1' })
      expect(String(fact.value)).toContain(triggerItem.title)
      expect(String(fact.value)).toContain(verdict.evidenceQuote)
      // 触发事实不进变化记录：变化仍是「市场数据动了什么」。
      expect(snapshot!.change?.facts.some(candidate => candidate.metric === 'news-sentiment') ?? false).toBe(false)
      // 只读接口与写路径共用同一个预计算：只读侧算出的当前指纹 == 写路径刚冻下的那份证据的指纹。
      // 「查看 / 再次解读」只比这一对；`snapshotHash` 的输入含 asOf，读写各算一次必然不同，不参与判断。
      const read = await runtime.readNewsInterpretation('news-trigger-1')
      // 冻结刚排上、运行还没跑完：如实说「在飞」，不假装已有解读。
      expect(read).toMatchObject({ state: 'in-flight', runId: expect.any(String) })
      expect(read.currentEvidenceFingerprint).toBe(buildEvidenceFingerprint({ facts: snapshot!.facts, evidenceRefs: snapshot!.evidenceRefs }))
      // 没有解读的条目走 none，且当前指纹仍然给得出来（界面据此判断能不能点）。
      await expect(runtime.readNewsInterpretation('not-a-real-item')).resolves.toMatchObject({ state: 'none', currentEvidenceFingerprint: null })
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }

    // 没有触发条目 → 没有指针（日历/时段/手动这条路照旧）。
    const plainRuntime = build(async () => evidence())
    try {
      plainRuntime.repository.appendEventGroup(group)
      await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!(
        { eventGroupId: group.id, triggerKey: 'manual.refresh', analysisPhase: 'correction', asOf }, context)
      expect(plainRuntime.repository.listSnapshots(group.id)[0]!.trigger).toBeUndefined()
    } finally {
      plainRuntime.dispose()
      await rm(directory, { recursive: true, force: true })
    }

    // 建不出证据引用 → 冻结直接失败，不跑模型、不留快照。
    const failingRuntime = build(async () => { throw new Error('evidence-read-failed') })
    try {
      failingRuntime.repository.appendEventGroup(group)
      await expect(handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!(
        { eventGroupId: group.id, triggerKey: 'manual.refresh', analysisPhase: 'correction', asOf, triggeredItemId: 'news-trigger-1', analysisKind: 'news' }, context))
        .rejects.toThrow('analysis-missing-evidence:news-trigger-evidence-missing')
      expect(failingRuntime.repository.listSnapshots(group.id)).toEqual([])
    } finally {
      failingRuntime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })
})

/**
 * 库里有、内存里没有（用户 2026-12-02 报的「这条新闻的引用建不出来」）。
 *
 * 界面新闻列表读的是持久化库；手动按条解读原来按 `pipeline.listItems()`（内存 Map）取条目。
 * 重启后没被重新采集的新闻，库里在、内存里没有 → 条目找不到 → 建组失败 → 读者看到
 * 「引用建不出来」。这一组把**快照文件存在、内存为空**这个真实形态钉住。
 */
describe('手动按条解读：条目只认持久化读口，内存 Map 不是判据', () => {
  const asOf = '2026-12-02T09:00:00.000Z'
  const persistedItem: IntelligenceItem = {
    itemId: 'item-persisted-only',
    primaryRawRecordId: 'raw-persisted',
    canonicalDedupeKey: 'coindesk-rss:persisted-only',
    sourceId: 'coindesk-rss',
    eventType: 'news',
    title: 'CoinDesk: ETF outflows slow for a third day',
    summary: 'Spot ETF outflows slowed on Tuesday.',
    url: 'https://example.invalid/news/persisted',
    sourceCategory: 'news',
    sourceTrust: 'high',
    publishedAt: '2026-12-02T08:30:00.000Z',
    detectedAt: '2026-12-02T08:31:00.000Z',
    severityHint: 'info',
    processingLabelsJson: JSON.stringify({ dataDomain: 'crypto-market' }),
    timelineStatus: 'new',
    normalizerVersion: 'v1'
  }

  /** 证据读口：与 R37 那条 e2e 同一形状——冻结要用它建出「触发项证据」。 */
  const evidenceOf = (item: IntelligenceItem) => () => {
    const ref = {
      evidenceRefId: `news:${item.itemId}`, itemId: item.itemId, sourceId: item.sourceId,
      occurredAt: item.publishedAt, publishedAt: item.publishedAt, detectedAt: item.detectedAt, computedAt: null,
      visibleAt: item.publishedAt, excerptHash: 'd'.repeat(64)
    }
    return Promise.resolve({
      state: 'available' as const,
      evidenceRefs: [ref],
      data: { evidenceRef: ref, title: item.title, excerpt: 'body', sourceUrl: item.url }
    })
  }

  async function seedSnapshotFile(directory: string): Promise<void> {
    await writeFile(join(directory, 'intelligence-pipeline-state.json'), JSON.stringify({
      items: [persistedItem], clusters: [], revisions: [], assessments: [],
      sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: []
    }), 'utf8')
  }

  it('库里在、内存里没有：写端点仍能建组、排到 news.manual', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mi-persisted-item-'))
    await seedSnapshotFile(directory)
    // 与相邻用例同一套 job 替身：入队经由 `enqueueDefinition`，断言的就是它收到的载荷。
    const enqueueDefinition = vi.fn(async (definition: { id: string }) => ({ id: definition.id }))
    const jobRuntime = {
      registerHandler: vi.fn(),
      enqueueDefinition,
      listRuns: () => [],
      waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId }))
    } as never
    const settings = createRuntimeSettingsService()
    // 内存里**没有**这条（`listItems` 空），只有持久化快照里有。
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      publicQueryService: { getEvidenceExcerpt: evidenceOf(persistedItem) } as never,
      latestNewsSentiment: () => ({
        itemId: persistedItem.itemId, sourceId: persistedItem.sourceId, publishedAt: persistedItem.publishedAt,
        scoredAt: '2026-12-02T08:32:00.000Z', polarity: 'bearish', strength: 4, confidence: 80, symbols: ['BTC'],
        reasonCode: 'etf-outflow', evidenceQuote: 'outflows slowed', engine: 'model', caveats: []
      }) as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: settings, dataDir: directory, now: () => asOf
    })
    try {
      const result = await runtime.requestNewsInterpretation(persistedItem.itemId)
      expect(result).toMatchObject({ state: 'queued', itemId: persistedItem.itemId })
      const group = runtime.repository.listEventGroups().find(candidate => candidate.eventRefs.includes(persistedItem.itemId))
      expect(group).toBeDefined()
      // 组键带的是这一条的标题（身份行与归并键都靠它），不是空串。
      expect(group?.mergeKey).toContain(persistedItem.title)
      expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
        payload: expect.objectContaining({ triggerKey: 'news.manual', analysisKind: 'news' })
      }))
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('库里和内存里都没有这一条：给具名原因，不建组、不排队', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mi-persisted-item-'))
    // 快照文件存在（所以不会退回内存），但里面没有这条；内存里也没有。
    await writeFile(join(directory, 'intelligence-pipeline-state.json'), JSON.stringify({
      items: [], clusters: [], revisions: [], assessments: [],
      sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: []
    }), 'utf8')
    const enqueueDefinition = vi.fn(async (definition: { id: string }) => ({ id: definition.id }))
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime: {
        registerHandler: vi.fn(), enqueueDefinition, listRuns: () => [],
        waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
        enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
        enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId }))
      } as never,
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      publicQueryService: { getEvidenceExcerpt: vi.fn(async () => undefined) } as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory, now: () => asOf
    })
    try {
      // 具名原因：不是裸码、也不并进「不够格」那一档——这条新闻我们根本没有。
      await expect(runtime.requestNewsInterpretation('item-never-existed'))
        .resolves.toMatchObject({ state: 'not-eligible', reason: 'item-not-found' })
      expect(enqueueDefinition).not.toHaveBeenCalled()
      expect(runtime.repository.listEventGroups()).toEqual([])
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('标题没落库时明说「没有记录」，不拿空标题建组', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mi-persisted-item-'))
    await writeFile(join(directory, 'intelligence-pipeline-state.json'), JSON.stringify({
      items: [{ ...persistedItem, title: '' }], clusters: [], revisions: [], assessments: [],
      sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: []
    }), 'utf8')
    const jobRuntime = {
      registerHandler: vi.fn(),
      enqueueDefinition: vi.fn(async (definition: { id: string }) => ({ id: definition.id })),
      listRuns: () => [],
      waitForRunTerminal: async () => ({ state: 'terminal', run: { status: 'completed' } }),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId }))
    } as never
    const runtime = registerMarketAnalysisRuntime({
      jobRuntime,
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      publicQueryService: { getEvidenceExcerpt: evidenceOf(persistedItem) } as never,
      latestNewsSentiment: () => ({
        itemId: persistedItem.itemId, sourceId: persistedItem.sourceId, publishedAt: persistedItem.publishedAt,
        scoredAt: '2026-12-02T08:32:00.000Z', polarity: 'bearish', strength: 4, confidence: 80, symbols: ['BTC'],
        reasonCode: 'etf-outflow', evidenceQuote: 'outflows slowed', engine: 'model', caveats: []
      }) as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      settingsService: createRuntimeSettingsService(), dataDir: directory, now: () => asOf
    })
    try {
      await expect(runtime.requestNewsInterpretation(persistedItem.itemId))
        .resolves.toMatchObject({ state: 'not-eligible', reason: 'news-title-not-recorded' })
      expect(runtime.repository.listEventGroups()).toEqual([])
    } finally {
      runtime.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
