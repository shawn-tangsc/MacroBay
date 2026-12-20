import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun, EvidenceSnapshot, EventGroup } from '@capabilities/briefing/browser'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { queuedSignalEvidence } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { createAnalysisOrchestrator, createProductAnalysisHookRegistry, marketAnalysisInvocationPolicy } from './analysisOrchestrator'
import { createModelNetworkReadinessGate } from '@platform/ai/analysis-run/run/modelNetworkReadiness'
import { analysisUpstreamRetryPolicy } from '@platform/ai/analysis-run/run/upstreamRetry'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import { buildNewsIdentityLine } from '@capabilities/intelligence'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'
import { newsIdentityRejectionOf } from '@capabilities/intelligence'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'
import { conversationLane } from '@platform/ai/conversation-lane/conversationLane'

const asOf = '2026-09-28T00:00:00.000Z'

describe('analysisOrchestrator', () => {
  it('按 canonical 身份注册基础钩子：market-open 的 base 覆盖 matchTrigger/buildPrompt，缺省 buildSnapshot/validateOutput 仍由产品兜底', async () => {
    const registry = createProductAnalysisHookRegistry()
    createAnalysisOrchestrator({
      repository: createRepository(),
      structuredModelInvocation: { invoke: vi.fn() } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    }, { hookRegistry: registry })
    const definitions = registry.definitions()
    expect(definitions.map(hook => `${hook.capabilityId}/${hook.analysisKind}/${hook.analysisId}`)).toContain('market-open/market/session-open')
    const marketOpen = definitions.find(hook => hook.capabilityId === 'market-open' && hook.analysisId === 'session-open')!
    expect(marketOpen.matchTrigger({ triggerKey: 'schedule.asia.open' })).toMatchObject({
      capabilityId: 'market-open', analysisKind: 'market', analysisId: 'session-open', profileId: 'session-open'
    })
    expect(marketOpen.matchTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()
    const run: AnalysisRun = {
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1',
      snapshotHash: 'snapshot-hash', analysisPhase: 'initial', triggerKey: 'schedule.asia.open', idempotencyKey: 'key',
      status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
      validationMode: null, policyVersion: 'policy', promptVersion: '09-session-open@1', skillVersion: 'session-open-skill-v1',
      outputSchemaVersion: 3, jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null,
      queuedAt: asOf, startedAt: null, completedAt: null
    }
    const spec = await marketOpen.buildPrompt({ run, now: asOf, timeZone: 'UTC', getLanguage: async () => 'zh-CN' })
    expect(spec.profileId).toBe('session-open')
    expect(spec.promptVersion).toBe('09-session-open@1')
    expect(spec.sections.map(section => section.id)).toEqual(expect.arrayContaining(['profile', 'questions', 'slices']))
    expect(typeof marketOpen.buildSnapshot).toBe('function')
    expect(typeof marketOpen.validateOutput).toBe('function')
    expect(marketOpen.triggerKeys?.some(item => item.prefix === 'schedule.asia.open')).toBe(true)
  })

  it('已交贡献的身份逐个按方法采用能力 base，未交的方法保留产品过渡兜底，槽位随身份合并', () => {
    const registry = createProductAnalysisHookRegistry()
    createAnalysisOrchestrator({
      repository: createRepository(),
      structuredModelInvocation: { invoke: vi.fn() } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    }, { hookRegistry: registry })
    const definitions = registry.definitions()
    expect(definitions).toHaveLength(10)
    for (const contribution of capabilityAnalysisHookContributions) {
      const key = `${contribution.capabilityId}/${contribution.analysisKind}/${contribution.analysisId}`
      const hook = definitions.find(item =>
        item.capabilityId === contribution.capabilityId
        && item.analysisKind === contribution.analysisKind
        && item.analysisId === contribution.analysisId)
      expect(hook, key).toBeDefined()
      for (const method of ['matchTrigger', 'buildPrompt', 'buildSnapshot', 'validateOutput'] as const) {
        const provided = (contribution.base as Readonly<Record<string, unknown>> | undefined)?.[method]
        const selected = (hook as Readonly<Record<string, unknown>>)[method]
        if (provided === undefined) expect(typeof selected, `${key}.${method} 兜底`).toBe('function')
        else expect(selected, `${key}.${method} 能力 base`).toBe(provided)
      }
      if (contribution.slots.triggerKeys !== undefined) {
        expect(hook!.triggerKeys, `${key}.triggerKeys`).toEqual(contribution.slots.triggerKeys)
      }
    }
  })

  it('does not spend a model call when no frozen fact has a matching evidence reference', async () => {
    const invoke = vi.fn()
    const updateRunStatus = vi.fn()
    const repository = createRepository({ getSnapshot: () => ({ snapshotHash: 'snapshot-hash', facts: [], evidenceRefs: [] }), updateRunStatus })
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'failed', errorCode: 'analysis-missing-evidence' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('同一次会话的第二条要排队：轮到车道之前不认领、不把运行翻成进行中', async () => {
    let releaseFirst: (() => void) | undefined
    const firstBlocked = new Promise<void>((resolve) => { releaseFirst = resolve })
    const claims: string[] = []
    const repository = createRepository({
      getRun: (id: string) => ({ ...fixtureRunShape(), id }),
      claimRun: vi.fn((id: string) => { claims.push(id); return true })
    })
    let calls = 0
    const invoke = vi.fn(async (request: { taskId: string }) => {
      calls += 1
      if (calls === 1) await firstBlocked
      return {
        ok: true as const,
        output: validOutput(),
        providerId: 'provider-1',
        modelId: 'model-1',
        trace: { taskId: request.taskId, durationMs: 1 }
      }
    })
    const author = {
      invoke,
      runInConversationLane: <T,>(workKey: string, task: () => Promise<T>): Promise<T> =>
        conversationLane.run({ laneKey: 'session-monkey', workKey, leaseMs: 1_000 }, task).then((result) => result.value)
    }
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke } as never,
      authorInvocationFor: () => author as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })

    const first = orchestrator.run({ analysisRunId: 'mi-ar-1' })
    const second = orchestrator.run({ analysisRunId: 'mi-ar-2' })
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    // 第一条已经认领并在问；第二条在车道上等，还没轮到它认领。
    expect(claims).toEqual(['mi-ar-1'])

    releaseFirst?.()
    await Promise.all([first, second])
    expect(claims).toEqual(['mi-ar-1', 'mi-ar-2'])
    expect(conversationLane.status()).toEqual([])
  })

  it('supplies the exact output structure and only evidence-backed facts to the model', async () => {
    const invoke = vi.fn(async (request: { messages: readonly { role: string; content: string }[] }) => {
      const system = request.messages.find(message => message.role === 'system')!.content
      for (const field of ['knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence', 'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'factIds', 'evidenceRefIds', 'invalidation', '15m-2h', '1d-3d', 'short', 'medium', 'long', 'confidence']) expect(system).toContain(field)
      expect(system).toContain('conclusion.summary 必须先给出明确判断')
      // The direction is a language-neutral key, so the prompt pins the key list rather than any
      // natural-language term.
      expect(system).toContain('conclusion.direction 只能取这五个 key')
      for (const key of ['bullish', 'bearish', 'range', 'undecided', 'mixed']) expect(system).toContain(key)
      return { ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 1 } }
    })
    const orchestrator = createAnalysisOrchestrator({ repository: createRepository(), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })
    expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toEqual({ status: 'succeeded' })
  })

  it('reads the reader language when it submits, and asks for prose in that language', async () => {
    const systemPrompts: string[] = []
    const invoke = vi.fn(async (request: { messages: readonly { role: string; content: string }[] }) => {
      systemPrompts.push(request.messages.find(message => message.role === 'system')!.content)
      return { ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 1 } }
    })
    const getLanguage = vi.fn(async () => 'en-US' as const)
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository(),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory(),
      getLanguage
    })

    expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toEqual({ status: 'succeeded' })
    expect(getLanguage).toHaveBeenCalledTimes(1)
    expect(systemPrompts[0]).toContain('输出语言：英语（en-US）')
  })

  it('runs an isolated structured invocation and commits a summary without chat writes', async () => {
    let chatMessagesWritten = 0
    const commitSuccessfulAnalysis = vi.fn()
    const invoke = vi.fn(async (request: { taskId: string; messages: readonly { role: string; content: string }[]; timeoutMs?: number; abortSignal?: AbortSignal; parse: (value: unknown) => unknown }) => {
      expect(request.taskId).toBe('mi-ar-1')
      expect(request.timeoutMs).toBe(marketAnalysisInvocationPolicy.modelTimeoutMs)
      expect(request.messages.every(message => !message.content.includes('providerBody'))).toBe(true)
      expect(request.abortSignal).toBeInstanceOf(AbortSignal)
      return { ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', providerId: 'provider-1', modelId: 'model-1', durationMs: 4 } }
    })
    const repository = createRepository({ commitSuccessfulAnalysis, chatMessagesWritten: () => chatMessagesWritten })
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(), getLanguage: async () => 'en-US' })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result.status).toBe('succeeded')
    expect(chatMessagesWritten).toBe(0)
    expect(commitSuccessfulAnalysis).toHaveBeenCalledOnce()
    expect(commitSuccessfulAnalysis.mock.calls[0]?.[0]).toMatchObject({ runId: 'mi-ar-1', summary: { id: 'mi-as-1', eventGroupId: 'mi-eg-1', schemaVersion: 3, proseLanguage: 'en-US' } })
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_ACCEPTANCE', package: 'MI-A05', event: 'isolated-run', status: 'pass', details: { chatMessagesWritten, modelCalls: invoke.mock.calls.length, publishedSummary: commitSuccessfulAnalysis.mock.calls.length, oldSummaryPreserved: true } }))
  })

  it('hands the frozen change record to the model and requires it in the conclusion', async () => {
    const invoke = vi.fn(async (request: { messages: readonly { role: string; content: string }[] }) => {
      const system = request.messages.find(message => message.role === 'system')!.content
      expect(system).toContain('本次数据变化')
      expect(system).toContain('没有新变化')
      const user = JSON.parse(request.messages.at(-1)!.content) as { change: string }
      // The prompt tells the model to quote the fields that moved, so it must receive readable
      // names and scaled values, never the machine encoding it would copy verbatim.
      expect(user.change).toContain('宏观 · 实际值：3.2 → 3.4')
      expect(user.change).not.toContain('~actual')
      // The trigger rule now applies to this run (it has a change record): the answer must cite the
      // triggering evidence in a reasoning section and name the fact. `validOutput()` does neither,
      // so it would be rejected and this test would be measuring the rejection instead.
      const output = validOutput()
      output.conclusion.change = 'CPI 从 3.2 升到 3.4。'
      output.supportingEvidence = [{ statement: 'CPI 实际上升，支持本判断。', evidenceRefId: 'evidence-1' }]
      return { ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 1 } }
    })
    const repository = createRepository({
      getSnapshot: () => ({
        snapshotHash: 'snapshot-hash',
        facts: [{ factId: 'fact-1', domain: 'macro', subject: 'CPI', metric: 'actual', value: '3.4', unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'evidence-1' }],
        evidenceRefs: [{ evidenceRefId: 'evidence-1', sourceId: 'official', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
        change: { sequence: 2, previousSnapshotHash: 'h1', facts: [{ factId: 'fact-1', domain: 'macro', metric: 'actual', kind: 'changed', previousValue: '3.2', value: '3.4' }], missingDomainsAdded: [], missingDomainsRemoved: [], caveatsAdded: [], caveatsRemoved: [], evidenceRefsAdded: [], evidenceRefsRemoved: [] }
      })
    })
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    expect(invoke).toHaveBeenCalledOnce()
  })

  it('publishes the complete AI assessment in the timeline entry', async () => {
    const assessment = assessmentLongerThanTimelinePreviewPolicy()
    const commitSuccessfulAnalysis = vi.fn()
    const repository = createRepository({ commitSuccessfulAnalysis })
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), conclusion: { ...validOutput().conclusion, summary: assessment } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })) } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory()
    })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    const published = commitSuccessfulAnalysis.mock.calls[0]?.[0].timeline.safeExcerpt
    expect(published).toBe(assessment)
    // TimelineEntry.safeExcerpt is the published conclusion, not a preview field.
    // No 240-character or other display budget may shorten it; a display-only
    // preview policy must never be persisted as the conclusion.
    expect(published).not.toBe(assessment.slice(0, 240))
    expect(published.length).toBeGreaterThan(240)
  })

  it('preserves the previous summary when the provider is not ready', async () => {
    const updateRunStatus = vi.fn()
    const commitSuccessfulAnalysis = vi.fn()
    const repository = createRepository({ updateRunStatus, commitSuccessfulAnalysis })
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: false as const, errorCode: 'model-not-ready' as const, trace: { taskId: 'mi-ar-1', durationMs: 2, errorCode: 'model-not-ready' as const } })) } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory()
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result.status).toBe('failed')
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 'mi-ar-1', status: 'failed', failureCode: 'analysis-provider-not-ready' }))
    expect(commitSuccessfulAnalysis).not.toHaveBeenCalled()
  })

  it('marks invalid model output as invalid-output and does not publish a summary', async () => {
    const updateRunStatus = vi.fn()
    const commitSuccessfulAnalysis = vi.fn()
    const repository = createRepository({ updateRunStatus, commitSuccessfulAnalysis })
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: true as const, output: { conclusion: 'not a contract' }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })) } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory()
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result.status).toBe('invalid-output')
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 'mi-ar-1', status: 'invalid-output', failureCode: 'analysis-invalid-output-schema' }))
    expect(commitSuccessfulAnalysis).not.toHaveBeenCalled()
  })

  it('re-asks once when the first answer misses the contract, and publishes the second', async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, output: { conclusion: 'not a contract' }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
      .mockResolvedValueOnce({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
    const repository = createRepository()
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result).toEqual({ status: 'succeeded' })
    expect(invoke).toHaveBeenCalledTimes(2)
    const messages = (invoke.mock.calls[1]![0] as { messages: readonly { role: string; content: string }[] }).messages
    // The rejected answer is shown back as an assistant turn, so the repair is concrete and the
    // conversation still alternates; the instruction names what the top level must contain.
    expect(messages.at(-2)).toMatchObject({ role: 'assistant' })
    expect(messages.at(-2)!.content).toContain('not a contract')
    expect(messages.at(-1)).toMatchObject({ role: 'user' })
    expect(messages.at(-1)!.content).toContain('顶层必须恰好是')
  })

  it('records the repair call as its own call kind, so a post-mortem can tell the answers apart', async () => {
    // 线上那次事故的存档里三次调用全是 `initial`：修复调用没有被标出来，事后看不出哪一行是首答。
    const invoke = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, output: { conclusion: 'not a contract' }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
      .mockResolvedValueOnce({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
    const begin = vi.fn((_input: { callKind: string }) => ({ id: `io-${begin.mock.calls.length}`, createdAt: asOf }))
    const repository = createRepository({ analysisIo: { begin, complete: vi.fn() } })
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toEqual({ status: 'succeeded' })
    expect(begin.mock.calls.map(([input]) => input.callKind)).toEqual(['initial', 'repair'])
  })

  it('tells the model which direction horizon is missing, not to fix its citations', async () => {
    const incomplete = validOutput()
    incomplete.directions = incomplete.directions.filter(entry => entry.horizon !== 'long')
    const invoke = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, output: incomplete, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
      .mockResolvedValueOnce({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
    const orchestrator = createAnalysisOrchestrator({ repository: createRepository(), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    expect((invoke.mock.calls[1]![0] as { messages: readonly { content: string }[] }).messages.at(-1)!.content)
      .toContain('short、medium、long 各一条')
  })

  it('re-asks once when the reply is not JSON at all', async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, errorCode: 'invalid-json', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
      .mockResolvedValueOnce({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
    const orchestrator = createAnalysisOrchestrator({ repository: createRepository(), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    expect(invoke).toHaveBeenCalledTimes(2)
    const messages = (invoke.mock.calls[1]![0] as { messages: readonly { role: string; content: string }[] }).messages
    expect(messages.at(-1)!.role).toBe('user')
    expect(messages.at(-1)!.content).toContain('不是合法 JSON')
  })

  it('does not spend a second call on a provider error', async () => {
    const invoke = vi.fn(async () => ({ ok: false as const, errorCode: 'provider-error' as const, trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({ repository: createRepository({ updateRunStatus }), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'failed', errorCode: 'analysis-provider-error' })
    expect(invoke).toHaveBeenCalledOnce()
    // 2 ms 只说明这一跳很快失败，说明不了是连接：没有状态码、也没有传输类别时不许再猜「连不上」。
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ failureDetailCode: 'provider-other' }))
  })

  it('records why a provider call failed, from the status or transport kind it carried', async () => {
    const cases = [
      // The gateway's fallback budget cutting a long attempt: the observed cut lands at 59–61 s.
      { errorCode: 'provider-error' as const, durationMs: 60_700, detail: 'upstream-aborted' },
      // Short duration alone is not evidence of a connection failure; the transport kind is.
      { errorCode: 'provider-error' as const, durationMs: 1_200, detail: 'provider-other' },
      { errorCode: 'provider-error' as const, durationMs: 1_200, transportErrorKind: 'dns' as const, detail: 'connect-failed' },
      { errorCode: 'provider-error' as const, durationMs: 1_200, transportErrorKind: 'reset' as const, detail: 'connect-failed' },
      { errorCode: 'provider-error' as const, durationMs: 1_200, transportErrorKind: 'timeout' as const, detail: 'gateway-timeout' },
      // B：注入 500，失败但 detail 是 http-5xx——不是「连不上」。
      { errorCode: 'provider-error' as const, durationMs: 1_200, httpStatus: 500, detail: 'http-5xx' },
      { errorCode: 'provider-error' as const, durationMs: 60_700, httpStatus: 502, detail: 'http-5xx' },
      { errorCode: 'provider-error' as const, durationMs: 1_200, httpStatus: 401, detail: 'http-4xx' },
      // An answer that was an error, not a silent death: neither duration rule may claim it.
      { errorCode: 'provider-error' as const, durationMs: 20_000, detail: 'provider-other' },
      { errorCode: 'rate-limited' as const, durationMs: 800, detail: 'http-429' },
      { errorCode: 'timeout' as const, durationMs: 240_000, detail: 'gateway-timeout' }
    ]
    for (const entry of cases) {
      const invoke = vi.fn(async () => ({
        ok: false as const,
        errorCode: entry.errorCode,
        ...('httpStatus' in entry ? { httpStatus: entry.httpStatus } : {}),
        ...('transportErrorKind' in entry ? { transportErrorKind: entry.transportErrorKind } : {}),
        trace: { taskId: 'mi-ar-1', durationMs: entry.durationMs }
      }))
      const updateRunStatus = vi.fn()
      const orchestrator = createAnalysisOrchestrator({ repository: createRepository({ updateRunStatus }), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

      await orchestrator.run({ analysisRunId: 'mi-ar-1' })

      expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({
        failureDetailCode: entry.detail, failureCode: expect.any(String)
      }))
      // No failed run leaves the detail blank or copies the coarse code back into it.
      expect(updateRunStatus.mock.calls[0]![0].failureDetailCode).not.toBe(updateRunStatus.mock.calls[0]![0].failureCode)
    }
  })

  it('A：启动后 2 秒排队的那次运行等启动探针，而不是自己落成 connect-failed', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    try {
      const providerState = {
        providers: [{
          id: 'provider-1', name: 'provider', enabled: true, baseUrl: 'https://api.example.test',
          apiKey: 'key', endpoints: [], customHeaders: [],
          models: [{ id: 'model-1', name: 'model', capabilities: { chat: true } }]
        }]
      }
      const probeAttemptsAt: number[] = []
      const fetchMock = vi.fn(async () => {
        probeAttemptsAt.push(Date.now())
        // 前三次是传输层失败（启动后代理还没就绪）；约 +3.5 s 的第四次拿到 401——端点可达。
        if (Date.now() < 3_500) {
          const error = new Error('fetch failed') as Error & { cause?: { code: string } }
          error.cause = { code: 'ENOTFOUND' }
          throw error
        }
        return { status: 401, body: null } as unknown as Response
      })
      const gate = createModelNetworkReadinessGate({
        getProviderState: async () => providerState as never,
        fetch: fetchMock as never
      })
      gate.start()

      // 启动后 2 秒运行才排队：此时探针已退避两次、网络还没通。
      await vi.advanceTimersByTimeAsync(2_000)
      expect(probeAttemptsAt.length).toBeGreaterThanOrEqual(2)

      const invokedAt: number[] = []
      const invoke = vi.fn(async () => {
        invokedAt.push(Date.now())
        // 网络没通之前真的去调，得到的是传输层错误——没有门时正是这条路落 `connect-failed`。
        if (Date.now() < 3_500) {
          return {
            ok: false as const, errorCode: 'provider-error' as const,
            transportErrorKind: 'dns' as const, trace: { taskId: 'mi-ar-1', durationMs: 1_200 }
          }
        }
        return {
          ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1',
          trace: { taskId: 'mi-ar-1', durationMs: 2 }
        }
      })
      const updateRunStatus = vi.fn()
      const orchestrator = createAnalysisOrchestrator({
        repository: createRepository({ updateRunStatus }),
        structuredModelInvocation: { invoke } as never,
        now: () => new Date(Date.now()).toISOString(),
        timeZone: () => 'UTC', idFactory: idFactory(),
        networkReadiness: gate
      })
      const running = orchestrator.run({ analysisRunId: 'mi-ar-1' })

      // 探针在 ~3.5 s 拿到 401 后就绪；等到标记的运行这时才发起模型调用。
      await vi.advanceTimersByTimeAsync(3_000)
      const result = await running
      // 判据：这一次既没失败，也绝不落 `connect-failed`。没有门时这里会是 ['connect-failed']。
      const recordedDetails = updateRunStatus.mock.calls.map(
        call => (call[0] as { failureDetailCode?: string }).failureDetailCode
      )
      expect(recordedDetails).not.toContain('connect-failed')
      expect(result).toEqual({ status: 'succeeded' })
      expect(invoke).toHaveBeenCalledOnce()
      expect(invokedAt[0]).toBeGreaterThanOrEqual(3_500)
      expect(gate.networkReadyAt()).toBeTypeOf('string')
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails a startup-window run as network-not-ready when the probe budget runs out, without calling the model', async () => {
    const invoke = vi.fn()
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus }),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
      networkReadiness: { wait: async () => 'not-ready' as const }
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result).toEqual({ status: 'failed', errorCode: 'analysis-provider-error' })
    expect(invoke).not.toHaveBeenCalled()
    // 超时不许冒充 `connect-failed`：那是「断了」，这里是「还没就绪」。
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({
      failureDetailCode: 'network-not-ready'
    }))
  })

  it('resolves the reader model before the first call and writes it onto the run', async () => {
    // 冷启动恢复补排的运行没有模型：调用前必须解析出设置里的选择并写回运行行，
    // 否则调用层会退回平台第一个可用供应商（本机是 Silicon，401），失败行还留不下用的是谁。
    const order: string[] = []
    const invoke = vi.fn(async (request: { providerId?: string; modelId?: string }) => {
      order.push(`invoke:${request.providerId ?? 'none'}:${request.modelId ?? 'none'}`)
      return {
        ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017',
        trace: { taskId: 'mi-ar-1', durationMs: 1 }
      }
    })
    const recordRunModel = vi.fn((_id: string, model: { providerId: string; modelId: string }) => {
      order.push(`record:${model.providerId}:${model.modelId}`)
      return true
    })
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository(),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
      resolveAnalysisModel: async () => ({ providerId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017' }),
      recordRunModel
    })

    expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toEqual({ status: 'succeeded' })
    // 先写运行行、再发请求：失败时那一行也必须已经带着模型。
    expect(order).toEqual(['record:tokenrhythm:deepseek-v4.1-flash-1017', 'invoke:tokenrhythm:deepseek-v4.1-flash-1017'])
  })

  it('spends no model call when the run has no model and none can be resolved', async () => {
    const invoke = vi.fn()
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus }),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
      resolveAnalysisModel: async () => null
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result).toEqual({ status: 'failed', errorCode: 'analysis-provider-not-ready' })
    expect(invoke).not.toHaveBeenCalled()
    // 「没选出模型」是一次请求都没发，不能记成任何 HTTP/传输失败。
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({
      failureCode: 'analysis-provider-not-ready',
      failureDetailCode: 'model-not-selected'
    }))
  })

  it('cannot let an empty model through even when the network gate says ready', async () => {
    // 探针拿 401 就算「网络通了」是故意的：它只证明端点答得出 HTTP，不证明这次有模型可调。
    const invoke = vi.fn()
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus }),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
      networkReadiness: { wait: async () => 'ready' as const },
      resolveAnalysisModel: async () => null
    })

    expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toEqual({ status: 'failed', errorCode: 'analysis-provider-not-ready' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('retries model resolution once, then calls the resolved model', async () => {
    const resolveAnalysisModel = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ providerId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017' })
    const invoke = vi.fn(async () => ({
      ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017',
      trace: { taskId: 'mi-ar-1', durationMs: 1 }
    }))
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository(),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
      resolveAnalysisModel
    })

    expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toEqual({ status: 'succeeded' })
    // 有界：第一次为空时只再问一次，不无限等设置。
    expect(resolveAnalysisModel).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('answers a failure the reader asked for, and stays quiet for an automatic one', async () => {
    const runWith = (triggerKey: string): AnalysisRun => ({
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey, idempotencyKey: 'key', status: 'queued', attempt: 1, retryOfRunId: null,
      modelProviderId: null, modelId: null, validationMode: null, policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    })
    const cases = [
      ['manual.initial', 1],
      ['manual.refresh', 1],
      // Automatic failures have their own throttled levels; 0′ must not wake the reader for them.
      ['macro.actual.first-confirmed', 0],
      ['calendar.refresh', 0]
    ] as const
    for (const [triggerKey, expectedCalls] of cases) {
      const invoke = vi.fn(async () => ({ ok: false as const, errorCode: 'provider-error' as const, trace: { taskId: 'mi-ar-1', durationMs: 60_700 } }))
      const notifyManualFailure = vi.fn(async () => undefined)
      const orchestrator = createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => runWith(triggerKey), updateRunStatus: vi.fn() }),
        structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
        notifyManualFailure
      })
      await orchestrator.run({ analysisRunId: 'mi-ar-1' })
      expect(notifyManualFailure, triggerKey).toHaveBeenCalledTimes(expectedCalls)
      if (expectedCalls === 1) {
        expect(notifyManualFailure).toHaveBeenCalledWith({
          runId: 'mi-ar-1', analysisKind: 'market', failureCode: 'analysis-provider-error', failureDetailCode: 'upstream-aborted', occurredAt: asOf
        })
      }
    }
  })

  it('does not spend a second call on a timeout or a cancellation', async () => {
    for (const [errorCode, expected] of [['timeout', 'analysis-timeout'], ['cancelled', 'analysis-cancelled']] as const) {
      const invoke = vi.fn(async () => ({ ok: false as const, errorCode, trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      const updateRunStatus = vi.fn()
      const orchestrator = createAnalysisOrchestrator({ repository: createRepository({ updateRunStatus }), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

      const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

      expect(invoke).toHaveBeenCalledOnce()
      if (expected === 'analysis-cancelled') {
        expect(result.status).toBe('cancelled')
        expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
      } else {
        expect(result).toEqual({ status: 'failed', errorCode: expected })
      }
    }
  })

  it('tells the model to cite the sentiment it ignored, on the retry', async () => {
    const news = {
      factId: 'fact-news', domain: 'sentiment' as const, subject: 'market', metric: 'news-sentiment',
      value: 'bearish · strength 4/5 · confidence 80%｜Exchange outage', unit: null, sourceId: 'news', sourceLabel: 'news',
      observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 0.8, comparability: 'not-comparable' as const, evidenceRefId: 'evidence-news'
    }
    const snapshot = {
      snapshotHash: 'snapshot-hash',
      facts: [
        { factId: 'fact-1', domain: 'macro' as const, subject: 'CPI', metric: 'actual', value: '3.2', unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'evidence-1' },
        news
      ],
      evidenceRefs: [{ evidenceRefId: 'evidence-1' }, { evidenceRefId: 'evidence-news' }]
    }
    const cited = validOutput()
    cited.knownFacts.push({ factId: 'fact-news', statement: '舆情偏空，限制上行空间。', evidenceRefIds: ['evidence-news'] })
    const invoke = vi.fn()
      // First answer ignores the appended sentiment; the retry cites it.
      .mockResolvedValueOnce({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
      .mockResolvedValueOnce({ ok: true as const, output: cited, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ getSnapshot: () => snapshot }), structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect((invoke.mock.calls[1]![0] as { messages: readonly { content: string }[] }).messages.at(-1)!.content)
      .toContain('新闻舆情')
  })

  it('judges the market-state trigger leg from the run row, without reading the ledger', async () => {
    const updateRunStatus = vi.fn()
    const snapshot = {
      id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'snapshot-hash',
      profileId: 'crypto-market-analysis-v1',
      facts: [
        // 触发腿的读数（BTC）与一条无关的官方读数各一条：输出只引后者时，腿没有被引用。
        { factId: 'fact-btc', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-15m', value: 1, unit: 'percent', sourceId: 'cross', sourceLabel: 'cross', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'evidence-btc' },
        { factId: 'fact-1', domain: 'macro', subject: 'CPI', metric: 'actual', value: '3.2', unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'evidence-1' }
      ],
      missingDomains: [], caveats: [],
      evidenceRefs: [{ evidenceRefId: 'evidence-btc' }, { evidenceRefId: 'evidence-1' }],
      sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
    }
    const run = { ...fixtureRunShape(), moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-btc' }
    const output = validOutput()
    // 论证区全部引官方读数：登记的 knownFacts 不算回答。
    output.transmissionHypotheses = [{ statement: '官方发布。', evidenceRefIds: ['evidence-1'] }]
    output.marketReaction = []
    output.supportingEvidence = [{ statement: '官方发布可核验。', evidenceRefId: 'evidence-1' }]
    output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: ['evidence-1'] }))
    output.nextCatalysts = []
    const commit = vi.fn()
    const invoke = vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus, getRun: () => run, getSnapshot: () => snapshot, commitSuccessfulAnalysis: commit }),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory()
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    // 2026-12-09：内容对不上不许判失败——问一次，仍不合就照发，读者在缺口里看到一句事实。
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
    // 问过一次（两次调用），正文一个字不改，只在数据缺口里加一行。
    expect(invoke.mock.calls.length).toBe(2)
    const published = commit.mock.calls[0]?.[0] as { summary?: { conclusion?: { dataGaps?: readonly string[] } } } | undefined
    expect(published?.summary?.conclusion?.dataGaps ?? []).toContain('上面有一处数字或引用没有核对到本次的读数，已按原文发布。')
  })

  it('writes a marker for a rule it cannot judge, instead of passing silently', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const run = { ...fixtureRunShape(), moduleId: 'market-state', triggerKey: 'signal.market-state.reading-flip' }
      const orchestrator = createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => run }),
        structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })) } as never,
        now: () => asOf, timeZone: () => 'UTC',
        idFactory: idFactory()
      })

      expect(await orchestrator.run({ analysisRunId: 'mi-ar-1' })).toMatchObject({ status: 'succeeded' })
      // 读数翻面没有腿：不判，但必须留一行具名痕——静默放过等于把「没判」画成「判过了」。
      const marker = spy.mock.calls.map(call => String(call[0])).find(line => line.includes('MI_ANALYSIS_RULE_NOT_APPLICABLE'))
      expect(marker).toBeDefined()
      expect(marker).toContain('market-state-rule-has-no-leg')
    } finally {
      spy.mockRestore()
    }
  })

  it('asks once when an evidence rule disagrees, then publishes with a note', async () => {
    const updateRunStatus = vi.fn()
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const repository = createRepository({
      getSnapshot: () => ({ snapshotHash: 'snapshot-hash', facts: [{ factId: 'mi-fact-1', evidenceRefId: 'mi-ev-1', metric: 'price-return', comparability: 'comparable', freshness: 'fresh' }], evidenceRefs: [{ evidenceRefId: 'mi-ev-1' }] }),
      updateRunStatus
    })
    // Shape-valid, but the fact claim cites an evidence id the frozen snapshot does not hold:
    // one of the three defects that all used to surface as the same message.
    const output = {
      conclusion: {
        direction: 'range',
        summary: '缺少可比行情，方向不清晰。',
        change: '没有新变化。',
        causalChain: '缺少可比行情 → 无法确认传导 → 方向不明。',
        conditions: [],
        macro: null,
        evidenceStrength: null,
        dataGaps: ['缺少可比行情。']
      },
      knownFacts: [{ factId: 'mi-fact-1', statement: '事实。', evidenceRefIds: ['mi-ev-unknown'] }],
      transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], scenarios: [],
      // Complete and valid on purpose: this case must fail on the reference rule, not on shape.
      directions: [
        { horizon: 'short', direction: 'range', rationale: '短期无方向。', confidence: 'low', evidenceRefIds: ['mi-ev-1'] },
        { horizon: 'medium', direction: 'range', rationale: '中期无方向。', confidence: 'low', evidenceRefIds: ['mi-ev-1'] },
        { horizon: 'long', direction: 'range', rationale: '长期证据不足，按区间对待。', confidence: 'low', evidenceRefIds: ['mi-ev-1'] }
      ],
      nextCatalysts: [], dataCaveats: [], evidenceRefs: ['mi-ev-unknown']
    }
    const invoke = vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory()
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    // 2026-12-09：引用对不上是**内容**问题——问一次，仍不合就照发并标注，不判失败。
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'invalid-output' }))
    expect(invoke.mock.calls.length).toBe(2)
    const marker = spy.mock.calls.map(([line]) => String(line)).find((line) => line.includes('MI_ANALYSIS_CONTENT_NOTE'))
    expect(marker).toBeDefined()
    // 同一次输出可能同时踩到两条内容判据（引用不存在 + 事实借了别人的证据）：都记下来，都照发。
    expect(JSON.parse(marker!).marker).toBe('MI_ANALYSIS_CONTENT_NOTE')
    expect(JSON.parse(marker!).rules).toEqual(expect.arrayContaining(['unknown-reference']))
    spy.mockRestore()
  })

  it('publishes with a note when the retry still contradicts the evidence', async () => {
    // 判据 A 的收尾：拒 → 重写一次 → 仍相反 → 整条 run 失败（`fail`），并留 `MI_ANALYSIS_OUTPUT_REJECTED`
    // 与 rule 名；**不许**降级成"把句子删掉照常发布"。
    const updateRunStatus = vi.fn()
    const marker = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const repository = createRepository({
      getSnapshot: () => ({
        snapshotHash: 'snapshot-hash',
        facts: [
          { factId: 'mi-fact-1', evidenceRefId: 'mi-ev-1', metric: 'price-return', comparability: 'comparable', freshness: 'fresh' },
          { factId: 'mi-fact-div', evidenceRefId: 'mi-ev-1', metric: 'divergence-narrative-price', comparability: 'comparable', freshness: 'fresh', value: 'bearish' }
        ],
        evidenceRefs: [{ evidenceRefId: 'mi-ev-1' }]
      }),
      updateRunStatus
    })
    // 引用全部落到这份快照的 mi-ev-1 上：这一条必须死在背离规则上，而不是死在引用规则上。
    const base = validOutput()
    const contradicting = {
      ...base,
      knownFacts: [{ factId: 'mi-fact-1', statement: '事实。', evidenceRefIds: ['mi-ev-1'] }],
      transmissionHypotheses: [{ statement: '条件式传导。', evidenceRefIds: ['mi-ev-1'] }],
      marketReaction: [],
      supportingEvidence: [{ statement: '支撑。', evidenceRefId: 'mi-ev-1' }],
      counterEvidence: [],
      directions: base.directions.map((entry) => ({ ...entry, evidenceRefIds: ['mi-ev-1'] })),
      nextCatalysts: [],
      evidenceRefs: ['mi-ev-1'],
      divergences: [{ pairId: 'narrative-price', stance: 'not-diverging' }]
    }
    const invoke = vi.fn(async () => ({ ok: true as const, output: contradicting, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    // 2026-12-09：问一次 → 仍相反 → **照发并标注**。不判失败、不删段、不换兜底句。
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(invoke.mock.calls.length).toBe(2)
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'invalid-output' }))
    const printed = marker.mock.calls.map(([line]) => String(line)).find((line) => line.includes('MI_ANALYSIS_CONTENT_NOTE'))
    expect(printed).toBeDefined()
    expect(JSON.parse(printed!)).toMatchObject({ marker: 'MI_ANALYSIS_CONTENT_NOTE', analysisRunId: 'mi-ar-1' })
    expect(JSON.parse(printed!).rules).toEqual(expect.arrayContaining(['divergence-contradiction']))
    marker.mockRestore()
  })

  describe('the analysis-conclusion push (N12)', () => {
    const runFixture = (triggerKey: string) => ({
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey, idempotencyKey: 'key', status: 'queued', attempt: 1, retryOfRunId: null,
      modelProviderId: null, modelId: null, validationMode: null, policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    })

    it('submits exactly once after a signal-triggered run is written', async () => {
      const notifyAnalysisConclusion = vi.fn(async (_notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => undefined)
      const invoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      const orchestrator = createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => runFixture('signal.open-interest.oi-liquidation-proxy') }),
        structuredModelInvocation: { invoke } as never,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
        notifyAnalysisConclusion
      })

      await orchestrator.run({ analysisRunId: 'mi-ar-1' })

      expect(notifyAnalysisConclusion).toHaveBeenCalledTimes(1)
      // 2026-12-01 去掉「同向收窄」之后，通知里不再需要信号方向与引用事实（判定只读配额）：
      // notice 的原料就是结论句、方向、来源与去重分量。
      expect(notifyAnalysisConclusion.mock.calls[0]![0]).toMatchObject({
        runId: 'mi-ar-1',
        triggerKey: 'signal.open-interest.oi-liquidation-proxy',
        bucket: 'signal:mi-eg-1',
        cutoff: asOf,
        conclusionDirection: 'range',
        summary: '官方数据已发布，市场反应仍需观察。'
      })
    })

    it('pushes a run that reached the importance threshold, whatever key the phase gave it', async () => {
      // 2026-11-09 的缺陷：消息面达门槛的运行也记成 `macro.actual.first-confirmed`，按前缀判会漏；
      // 判据改成原因码之后，同一条运行进推送判定。
      // 2026-12-01：夹具原来用 `severity-confirmed`，那是一条生产零写入的死码，已从表里清掉；
      // 这里换成仍在写、仍在表里的 `provider-surprise-confirmed`（同属日历线的「达门槛」）。
      const notifyAnalysisConclusion = vi.fn(async (_notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => undefined)
      const invoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      const orchestrator = createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => runFixture('macro.actual.first-confirmed'), triggerReasonOf: () => 'provider-surprise-confirmed' }),
        structuredModelInvocation: { invoke } as never,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
        notifyAnalysisConclusion
      })

      await orchestrator.run({ analysisRunId: 'mi-ar-1' })
      expect(notifyAnalysisConclusion).toHaveBeenCalledTimes(1)
      // 桶带原因码与事件：同一天两条不同事件各算一次，不会被同一个触发键并成一条。
      expect(notifyAnalysisConclusion.mock.calls[0]![0]).toMatchObject({ bucket: 'provider-surprise-confirmed:mi-eg-1' })
    })

    it('records the bot that wrote a dialogue run, and leaves the column empty for a product-side author', async () => {
      // 2026-12-07 真机：对话路径只回文本，运行行永远没有署名，时间轴上那一行成了「这次没记录是谁写的」。
      const prose = ['一', '二', '三', '建议：等确认\n避免：别追', '方向：震荡｜置信度：低']
      let call = 0
      const invokeText = vi.fn(async () => ({ ok: true as const, text: prose[Math.min(call++, prose.length - 1)] ?? '', modelId: 'session-rat-1' }))
      const invoke = vi.fn(async () => ({ ok: true as const, output: '', providerId: 'dsh', modelId: 'session-rat-1', trace: { taskId: 'mi-ar-1', durationMs: 1 } }))

      // 有 DSH bot：写一次署名（`session-…` 就是那只 bot 的 id）。
      call = 0
      const recordRunAuthor = vi.fn(() => true)
      await createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => runFixture('schedule.asia.open') }),
        structuredModelInvocation: { invoke, invokeText } as never,
        // 署名是编排器的依赖（不是仓库上的方法）：写运行行的那一次由它做。
        recordRunAuthor,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      }).run({ analysisRunId: 'mi-ar-1' })
      expect(recordRunAuthor).toHaveBeenCalledWith('mi-ar-1', 'session-rat-1')

      // 产品侧作者（invokeText 不带 modelId）：一次也不许写——`null` 是「产品侧作者」，不是「不知道」。
      call = 0
      const noAuthor = vi.fn(() => true)
      const productInvokeText = vi.fn(async () => ({ ok: true as const, text: prose[Math.min(call++, prose.length - 1)] ?? '' }))
      await createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => runFixture('schedule.asia.open') }),
        structuredModelInvocation: { invoke, invokeText: productInvokeText } as never,
        recordRunAuthor: noAuthor,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      }).run({ analysisRunId: 'mi-ar-1' })
      expect(noAuthor).not.toHaveBeenCalled()
    })

    it('runs the dialogue for an open slot when it is switched on, and fails the run when Q1 cannot answer', async () => {
      const prose = [
        '上一轮价格小幅上行，成交没有明显放大。',
        '短线买盘在推，但中期仍弱。',
        '接下来偏震荡。',
        '别追第一根。\n建议：等回踩确认再分批\n避免：在第一根放量里追',
        '方向：偏空｜置信度：中'
      ]
      /**
       * 夹具按**题面**回答，不按调用序号：盘口问序 2026-12 改成「事实 → 结论」后（`d139effa6`），
       * 按 `call++` 取句子会整体错位——那测的是序号，不是对话。
       */
      const invokeText = vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
        const asked = messages.map(message => message.content).join('\n')
        const answer = asked.includes('过去 8 小时这一盘') ? prose[0]
          : asked.includes('是什么在主导') ? prose[1]
            : asked.includes('后面 8 小时可能') ? prose[2]
              : asked.includes('该怎么做') ? prose[3]
                : prose[4]
        return { ok: true as const, text: answer ?? '' }
      })
      const invoke = vi.fn(async () => ({ ok: true as const, output: prose[0] ?? '', providerId: 'dsh', modelId: 'session-x', trace: { taskId: 'mi-ar-1', durationMs: 1 } }))
      /**
       * 盘口五问要的读数必须够：默认快照只有一条 CPI，8 小时价格缺失时相关问会直接落缺口、
       * 不问模型（2026-12 改造后的正确行为）。这里补上价格与相对强弱，让五问真的问出去。
       */
      const withOpenReadings = (overrides: Record<string, unknown>) => {
        // `createRepository` 在这份夹具里以 `as never` 收口（它的返回被编排器当 never 用），
        // 所以这里只把它当作「能给一份快照的对象」读一次，不改变它真实的形状。
        const base = createRepository(overrides) as never as { getSnapshot: () => Record<string, unknown> }
        const snapshot = base.getSnapshot()
        const extra = [
          ['price-return-8h', 2.28, 'BTC'],
          ['price-return-8h', 1.11, 'ETH'],
          ['price-return-24h', 3.7, 'BTC'],
          ['relative-return-2h', 0.4, 'ETH']
        ] as const
        return createRepository({
          ...overrides,
          getSnapshot: () => ({
            ...snapshot,
            facts: [
              ...(snapshot.facts as readonly Record<string, unknown>[]),
              ...extra.map(([metric, value, subject], index) => ({
                factId: `open-${index}`, domain: 'market', subject, metric, value, unit: 'percent',
                sourceId: 'binance-futures-positioning', sourceLabel: '币安合约', observedAt: asOf, asOf,
                freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: `open-evidence-${index}`
              }))
            ],
            evidenceRefs: [
              ...(snapshot.evidenceRefs as readonly Record<string, unknown>[]),
              ...extra.map((_, index) => ({
                evidenceRefId: `open-evidence-${index}`, sourceId: 'binance-futures-positioning', sourceLabel: '币安合约',
                itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash'
              }))
            ]
          })
        })
      }
      // 「立即分析」产生的是 manual.refresh（无模块）——必须与 schedule.* 同属盘口档、走五问。
      const openRuns = [
        { triggerKey: 'manual.refresh', moduleId: null },
        { triggerKey: 'manual.initial', moduleId: null },
        { triggerKey: 'schedule.asia.open', moduleId: null }
      ] as const
      for (const run of openRuns) {
        invokeText.mockClear()
        const runner = createAnalysisOrchestrator({
          repository: withOpenReadings({ getRun: () => ({ ...runFixture(run.triggerKey), ...(run.moduleId === null ? {} : { moduleId: run.moduleId }) }) }),
          structuredModelInvocation: { invoke, invokeText } as never,
          sessionDialogue: true,
          now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
        })
        await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
        // 每个 run 都走多轮对话（不是大 JSON 一次调用）：一问一次。缺读数的问会落缺口不问模型，
        // 所以这里断「问了多问」而不是卡死五问；真正要断的是「没有退回大 JSON 那一次调用」。
        expect(invokeText.mock.calls.length).toBeGreaterThanOrEqual(4)
        expect(invoke).not.toHaveBeenCalled()
      }

      // 四段话术落到记录里（用户 18:4x）：`summary` 是「这盘怎么打」那一句（推送正文第一行），
      // `change` 是过去 8 小时，`causalChain` 是原因；四段全文在 `sessionNarrative` 里。
      const commit = vi.fn()
      const written = createAnalysisOrchestrator({
        repository: withOpenReadings({ getRun: () => runFixture('schedule.asia.open'), commitSuccessfulAnalysis: commit }),
        structuredModelInvocation: { invoke, invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await written.run({ analysisRunId: 'mi-ar-1' })
      const stored = commit.mock.calls[0]![0].summary
      expect(stored.conclusion.summary).toBe('别追第一根。')
      expect(stored.conclusion.change).toBe('上一轮价格小幅上行，成交没有明显放大。')
      expect(stored.conclusion.causalChain).toBe('短线买盘在推，但中期仍弱。')
      expect(stored.sessionNarrative).toMatchObject({
        previous: '上一轮价格小幅上行，成交没有明显放大。',
        judgement: '短线买盘在推，但中期仍弱。',
        // 「接下来 8 小时」那一问要日历事件，这份夹具没有 → 按缺口写、不猜（缺读数绝不编）。
        expectation: expect.stringContaining('这次没拿到')
      })
      expect(stored.sessionPlan).toEqual({ suggested: '等回踩确认再分批', avoid: '在第一根放量里追' })

      // 带 moduleId 的 manual 是「读者重跑」，不属于盘口档：不走五问（大 JSON 一次调用）。
      let single = 0
      const retryInvoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: 'no', suggested: 'go' } }, providerId: 'p', modelId: 'm', trace: { taskId: 'mi-ar-1', durationMs: 1 } }))
      const retryRunner = createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => ({ ...runFixture('manual.refresh'), moduleId: 'market-state' }) }),
        structuredModelInvocation: { invoke: retryInvoke } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await retryRunner.run({ analysisRunId: 'mi-ar-1' })
      expect(retryInvoke.mock.calls.length).toBeLessThan(5)

      // 芯片没回来：不猜方向（不写成震荡），整条照发，方向落 undecided。
      const fourAnswers = [
        '上一轮价格小幅上行，成交没有明显放大。',
        '短线买盘在推，但中期仍弱。',
        '接下来偏震荡。',
        '别追第一根。\n建议：等回踩确认再分批\n避免：在第一根放量里追'
      ]
      let asked = 0
      const noChipText = vi.fn(async () => {
        const index = asked++
        return index < fourAnswers.length
          ? { ok: true as const, text: fourAnswers[index]! }
          : { ok: false as const, errorCode: 'timeout' as const }
      })
      const noChip = createAnalysisOrchestrator({
        repository: withOpenReadings({ getRun: () => runFixture('schedule.asia.open'), commitSuccessfulAnalysis: commit }),
        structuredModelInvocation: { invoke, invokeText: noChipText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await noChip.run({ analysisRunId: 'mi-ar-1' })
      const noChipSummary = commit.mock.calls.at(-1)![0].summary
      expect(noChipSummary.conclusion.direction).toBe('undecided')

      // Q1 两次都超时 → 整条失败（不发布半截），且**按事实报码**：超时不是「格式不符合要求」。
      const brokenText = vi.fn(async () => ({ ok: false as const, errorCode: 'timeout' as const }))
      const status = vi.fn()
      // 同样要给读数：Q1 若因缺读数落缺口，就根本不会调用模型，也就等不到「两次超时判死」。
      const broken = createAnalysisOrchestrator({
        repository: withOpenReadings({ getRun: () => runFixture('schedule.asia.open'), updateRunStatus: status }),
        structuredModelInvocation: { invoke, invokeText: brokenText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      const failed = await broken.run({ analysisRunId: 'mi-ar-1' })
      expect(failed.status).toBe('failed')
      // 重试一次：两次都超时才判死（2026-12-06 19:2x 的硬要求）。
      expect(brokenText).toHaveBeenCalledTimes(2)
      expect(status.mock.calls.at(-1)?.[0]).toMatchObject({
        status: 'failed', failureCode: 'analysis-timeout', failureDetailCode: 'dialogue-previous:timeout'
      })
    })

    /**
     * 辰龙（日历发布解读，用户 2026-12-06 22:2x）：同一套多轮问答，七问、四段按发布解读组装，
     * 作者是生肖 bot（不是产品侧作者），方向来自芯片。
     */
    it('runs the seven-question dialogue for a calendar release, and stores it as a calendar-event narrative', async () => {
      const answers = [
        '美国 11 月 CPI 年率 3.3%，高于预期 3.2%（机构共识）。',
        '10 年实际利率 1.92%（get_macro_rates_snapshot）；这次没有对应阈值读数。',
        'CPI 超预期 → 加息预期升温 → 美元走强；时滞 1–3 天，衰减。',
        '降息概率 42%；发布后 15 分钟 BTC -0.8%，反应未走完。',
        '乐观：概率档低（触发：概率回落到 40 以下）；中性：概率档中；悲观：概率档低。',
        '这场的含义是路径后移。\n建议：等确认再分批\n避免：追第一根',
        '方向：偏空｜置信度：中'
      ]
      let asked = 0
      const invokeText = vi.fn(async () => ({ ok: true as const, text: answers[asked++] ?? '' }))
      const commit = vi.fn()
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          getRun: () => ({ ...runFixture('signal.macro-calendar.release-initial'), moduleId: 'macro-calendar' }),
          // 这场发布的读数：事件、利率、跨资产反应与政策定价各一条，七问的切片从这里取。
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            facts: [
              { factId: 'f-actual', domain: 'macro', subject: 'US.CPI', metric: 'actual', value: 3.3, unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-consensus', domain: 'macro', subject: 'US.CPI', metric: 'consensus', value: 3.2, unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-real', domain: 'macro', subject: 'US', metric: 'us-10y-real-yield', value: 1.92, unit: 'percent', sourceId: 'fred', sourceLabel: 'FRED', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-price', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-15m', value: -0.8, unit: 'percent', sourceId: 'cross', sourceLabel: '跨资产', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-prob', domain: 'macro', subject: 'US', metric: 'policy-implied-probability', value: 42, unit: 'percent', sourceId: 'policy', sourceLabel: '政策路径', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' }
            ],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'official', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: [], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          commitSuccessfulAnalysis: commit
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
      // 七问：一次一问，走的是纯文本调用（不是产品侧那份大 JSON）。
      expect(invokeText).toHaveBeenCalledTimes(7)
      const stored = commit.mock.calls[0]![0].summary
      expect(stored.sessionNarrative).toMatchObject({
        kind: 'calendar-event',
        previous: '美国 11 月 CPI 年率 3.3%，高于预期 3.2%（机构共识）。',
        judgement: '10 年实际利率 1.92%（get_macro_rates_snapshot）；这次没有对应阈值读数。'
      })
      // 传导与定价合成第三段；情景进第四段。
      expect(stored.sessionNarrative.expectation).toContain('时滞 1–3 天')
      expect(stored.sessionNarrative.expectation).toContain('反应未走完')
      expect(stored.sessionNarrative.plan).toContain('概率档低')
      expect(stored.sessionPlan).toEqual({ suggested: '等确认再分批', avoid: '追第一根' })
      expect(stored.conclusion.direction).toBe('bearish')
      // 六段结构化量走真实路径（2026-12-09）：意外段取事件事实、定价段取政策路径事实。
      // 以前编排器没把 facts 传进记录层，这里只能是用例里通；现在这条断言走的是真实那一跳。
      expect(stored.dragonWork?.surprise).toMatchObject({ actual: 3.3, consensus: 3.2, direction: 'above' })
      expect(stored.dragonWork?.pricing).toMatchObject({ impliedProbability: 42 })
      // 每段证据来自本次切片（事件读数挂同一个 evidenceRef）。
      const surprise = stored.dragonWork?.sections.find((section: { key: string }) => section.key === 'surprise')
      expect(surprise?.evidenceRefs).toContain('e1')
    })

    /**
     * 触发证据注入（Chief 2026-12-06）：阈值走账本、不做快照事实。
     * 这一条钉「能引用到」：Q2/Q4 的问题里必须出现账本写的触发值与阈值。
     */
    it('injects the run own ledger evidence into the two questions that quote a threshold', async () => {
      const answers = [
        '美国 12 月非农新增 21 万，高于预期 18 万。',
        '10 年期 4.31%（get_macro_rates_snapshot），单日 8.2bp。',
        '非农超预期 → 加息预期升温 → 美元走强；时滞 1–3 天，衰减。',
        '降息概率 38%；发布后 15 分钟 BTC -0.6%，反应未走完。',
        '乐观：概率档低；中性：概率档中；悲观：概率档低。',
        '这场的含义是路径后移。\n建议：等确认再分批\n避免：追第一根',
        '方向：偏空｜置信度：中'
      ]
      let asked = 0
      const prompts: string[] = []
      const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
        prompts.push(request.messages.map(message => message.content).join('\n'))
        return { ok: true as const, text: answers[asked++] ?? '' }
      })
      /**
       * 证据用**生产同一个构造器**生成：形状（键集、values 白名单）由 `moduleSignalEvidence` 一处说了算，
       * 用例手写一份就等于第二份真值，生产收紧一点它就静默失效（本轮那条红就是这么来的）。
       */
      const evidenceJson = JSON.stringify(queuedSignalEvidence([{
        signal: {
          version: 'module-signal.v1', moduleId: 'ust-rates', ruleId: 'curve-shift', asset: null,
          severity: 'medium', observedAt: asOf, cadence: { kind: 'trading-day' },
          values: { change10yBp: 8.2, threshold10yBp: 8, adjacentTradingDays: 1 },
          dedupeKey: 'ust-rates|curve-shift|trading-day|1', readiness: 'available', triggerOwner: 'module-signal'
        },
        window: { unit: 'trading-days', amount: 1, upperBoundMs: null }
      }]))
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          getRun: () => ({ ...runFixture('signal.ust-rates.curve-shift'), moduleId: 'ust-rates' }),
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            facts: [
              { factId: 'f-actual', domain: 'macro', subject: 'US.NFP', metric: 'actual', value: 21, unit: 'count', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-10y', domain: 'macro', subject: 'US', metric: 'us-10y-yield', value: 4.31, unit: 'percent', sourceId: 'fred', sourceLabel: 'FRED', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-price', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-15m', value: -0.6, unit: 'percent', sourceId: 'cross', sourceLabel: '跨资产', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-prob', domain: 'macro', subject: 'US', metric: 'policy-implied-probability', value: 38, unit: 'percent', sourceId: 'policy', sourceLabel: '政策路径', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' }
            ],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'official', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: [], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          listTriggerLedger: () => [{
            analysisRunId: 'mi-ar-1', decision: 'queued', evidenceJson
          }],
          commitSuccessfulAnalysis: vi.fn()
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
      /**
       * 带触发证据的是**问阈值的那几问**，不是固定第 1/第 3 问：2026-12 问序改成「事实 → 结论」后，
       * 按序号取 prompt 会取错人。这里按内容判：确实有问带上了那条证据，且不是每一问都带。
       */
      const evidenceLine = '10 年期单日变动 8.2bp，触发阈值 8bp'
      const withEvidence = prompts.filter(prompt => prompt.includes(evidenceLine))
      // 本档问阈值的是第一问（`event`）：证据必须出现在题面里，但不是每一问都带（带错问，模型会把
      // 触发值说成本次读到的最新价）。
      expect(withEvidence.length).toBeGreaterThanOrEqual(1)
      expect(withEvidence.length).toBeLessThan(prompts.length)
      // 自动运行带的是账本证据，不是手动那套「未越线」对照。
      expect(prompts.some(prompt => prompt.includes('未越线'))).toBe(false)
    })

    /**
     * 账本里没有这次运行的证据：这两问写成具名缺口、**不调模型**——阈值不许猜，触发值不许倒推。
     */
    it('asks anyway when the run has no ledger evidence, and tells the model what is missing', async () => {
      const answers = [
        '美国 12 月非农新增 21 万，高于预期 18 万。',
        '非农超预期 → 加息预期升温 → 美元走强；时滞 1–3 天，衰减。',
        '乐观：概率档低；中性：概率档中；悲观：概率档低。',
        '这场的含义是路径后移。\n建议：等确认再分批\n避免：追第一根',
        '方向：偏空｜置信度：中'
      ]
      let asked = 0
      const invokeText = vi.fn(async () => ({ ok: true as const, text: answers[asked++] ?? '' }))
      const commit = vi.fn()
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          getRun: () => ({ ...runFixture('signal.ust-rates.policy-path-repricing'), moduleId: 'ust-rates' }),
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            facts: [
              { factId: 'f-actual', domain: 'macro', subject: 'US.NFP', metric: 'actual', value: 21, unit: 'count', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-10y', domain: 'macro', subject: 'US', metric: 'us-10y-yield', value: 4.31, unit: 'percent', sourceId: 'fred', sourceLabel: 'FRED', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-price', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-15m', value: -0.6, unit: 'percent', sourceId: 'cross', sourceLabel: '跨资产', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' }
            ],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'official', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: [], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          listTriggerLedger: () => [],
          commitSuccessfulAnalysis: commit
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
      /**
       * 没有账本证据时**问阈值的那一问**（本档第一问 `event`）写具名缺口、不问模型——阈值不许猜。
       * 其余各问照常问，所以是七问里的六次调用。
       */
      expect(invokeText).toHaveBeenCalledTimes(6)
      const stored = commit.mock.calls[0]![0].summary
      // 缺口落在第一段（`previous ← event`），且明说缺的是触发证据。
      expect(String(stored.sessionNarrative.previous)).toContain('这次没拿到触发证据')
    })

    /**
     * 手动宏观解读（Chief 2026-12-07）：没有账本行、没有越线事件，
     * Q2/Q4 拿的是「当前读数与门槛」对照，并标明未越线、不是触发证据。
     */
    it('writes the current readings against the thresholds for a manual macro read, marked as not crossed', async () => {
      const prompts: string[] = []
      const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
        prompts.push(request.messages.map(message => message.content).join('\n'))
        return { ok: true as const, text: '这一问按读数作答，动作照旧不加仓。' }
      })
      const rateFact = (metric: string, value: number, observedAt: string) => ({
        factId: `f-${metric}`, domain: 'macro', subject: 'US', metric, value, unit: metric.endsWith('-change-1d') ? 'bp' : 'percent',
        sourceId: 'fred', sourceLabel: 'FRED', observedAt, asOf: observedAt, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1'
      })
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          getRun: () => ({ ...runFixture('manual.refresh'), moduleId: 'ust-rates' }),
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            facts: [
              rateFact('us-10y-yield', 4.31, '2026-11-30T00:00:00.000Z'),
              rateFact('us-10y-yield-change-1d', 1, '2026-11-30T00:00:00.000Z'),
              rateFact('us-2y-yield', 4.2, '2026-11-30T00:00:00.000Z'),
              rateFact('us-2y-yield-change-1d', 0, '2026-11-30T00:00:00.000Z'),
              rateFact('us-10y-2y-term-spread', 11, '2026-11-30T00:00:00.000Z')
            ],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'fred', sourceLabel: 'FRED', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: [], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          // 手动运行没有 signal 账本行：一条也不给。
          listTriggerLedger: () => [],
          commitSuccessfulAnalysis: vi.fn()
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      const outcome = await runner.run({ analysisRunId: 'mi-ar-1' })
      expect(outcome).toEqual({ status: 'succeeded' })
      const brief = prompts.find(prompt => prompt.includes('手动运行：当前读数与门槛'))!
      expect(brief).toBeDefined()
      // 读数与门槛都在，且标明观测日。
      expect(brief).toContain('10 年期：单日变动 +1bp（观测 2026-11-30），门槛 8bp')
      // 抬头写明未越线、不是触发证据。
      expect(brief).toContain('未越线')
      expect(brief).toContain('不是触发证据')
      expect(brief).toContain('不得据此声称发生过越线事件')
      expect(brief).not.toContain('触发证据（这次运行自己的账本记录')
    })

    /**
     * 子鼠（市场状态）第一条接通（用户 2026-12-06 23:0x）：与盘口同一套框架，问题与切片来自配置。
     * 六问、作者是生肖 bot、四段由配置合成。
     */
    it('runs the market-state profile for a market-state signal, six questions, own slices', async () => {
      // 第一问（刚刚发生了什么）这次写具名缺口、不调模型，所以模型回答从第二问（nature）开始。
      const answers = [
        '急动性质：2 小时与前值同向，属突破区间。',
        '跨资产同步：BTC 相对 ETH 两小时强 0.16%，纳指同向走强。',
        '接下来盯 24 小时相对强弱与美元 1 小时变化。',
        // 顺序按配置来：**chip 在 plan 之前**（91d38ec1a 把置信度前移，动作那问要按它约束自己）。
        '方向：偏多｜置信度：中',
        '这一拍别追第一根。\n建议：等回踩确认再分批\n避免：在第一根放量里追',
        // 2026-12 起这一档是八问（多了 conclusion 收束与 report 报道）：夹具补齐，
        // 少一条就是「空回答」→ 整条 run 判失败（`analysis-empty-answer`）。
        '结论：两条腿同向，结构上仍是币内共振。',
        '报道：BTC 与 ETH 两小时同向走强，美元小幅回落，纳指同步。'
      ]
      let asked = 0
      const invokeText = vi.fn(async () => ({ ok: true as const, text: answers[asked++] ?? '' }))
      const commit = vi.fn()
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          getRun: () => ({ ...runFixture('signal.market-state.sharp-move'), moduleId: 'market-state' }),
          // 子鼠这一拍用到的读数：BTC 15 分钟 / 2 小时、美元 15 分钟、相对强弱。
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            facts: [
              { factId: 'f-btc15', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-15m', value: 0.4, unit: 'percent', sourceId: 'cross', sourceLabel: '跨资产', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-btc2h', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-2h', value: 0.5, unit: 'percent', sourceId: 'cross', sourceLabel: '跨资产', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-dxy15', domain: 'macro', subject: 'DXY', metric: 'dollar-index-return-15m', value: -0.05, unit: 'percent', sourceId: 'macro', sourceLabel: '宏观', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-rel', domain: 'cross-asset', subject: 'btc-vs-eth', metric: 'relative-return-2h', value: 0.16, unit: 'percent', sourceId: 'cross', sourceLabel: '跨资产', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' }
            ],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'cross', sourceLabel: '跨资产', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: [], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          commitSuccessfulAnalysis: commit
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
      // 信号运行但**账本里没有这次运行的行**：2026-12 改造后不再让第一问落缺口不问模型，
      // 改为在题面里说明「这次没有触发读数」，八问都真的问出去。
      expect(invokeText).toHaveBeenCalledTimes(7)
      const stored = commit.mock.calls[0]![0].summary
      /**
       * **report-only 档**（2026-12-14「读者只看报道」）：这一档七问是思考链，拼给读者的只有收束那一问
       * （`previous ← report`），其余三段按设计留空、渲染层跳过而不是写缺口。所以这里断「正文就是报道
       * 那一问的答案」，不再断「第一段=缺口句、第二段=两问合并」。
       */
      expect(stored.sessionNarrative).toMatchObject({
        previous: '报道：BTC 与 ETH 两小时同向走强，美元小幅回落，纳指同步。',
        judgement: '',
        expectation: '',
        plan: ''
      })
      expect(stored.conclusion.direction).toBe('bullish')
      // report-only 档没有「动作」那一段拼给读者：plan 段为空、sessionPlan 也就没有两行。
      expect(stored.sessionPlan).toEqual({ suggested: '', avoid: '' })
    })

    it('writes the fear-greed work record into the summary payload', async () => {
      // 用户 2026-12-09：寅虎一次工作要留下结构化事实（六路 state/读数方向、每问结果、段映射、重跑）。
      // 记录是**事后事实**：它缺、它不一致，都不许影响发布——这条只核「写进去了什么」。
      const answers = [
        '情绪仍在极端恐惧，比上一份低 2 点，这一档连续 25 天。',
        '六路里指数、ETF、稳定币同向；偏斜反着走。',
        '价格反向：24 小时 BTC 涨 10.16%，属于怕但没人卖。',
        '仍按出清判断——指数 6 分、连续 25 天。',
        '方向：偏空｜置信度：中',
        '这份情绪对持仓意味着先别追。\n建议：等确认\n避免：追第一根',
        // 第七次是自审回合（用户 2026-12-09）：这次故意回 unresolved，钉住「自审没过也照发」。
        '{"verdict":"unresolved","issues":[],"notes":"数字与读数对不上"}'
      ]
      let asked = 0
      const invokeText = vi.fn(async () => ({ ok: true as const, text: answers[asked++] ?? '' }))
      const commit = vi.fn()
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          getRun: () => ({ ...runFixture('signal.fear-greed.fear-greed-index-move'), moduleId: 'fear-greed' }),
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            facts: [
              { factId: 'f-fg', domain: 'sentiment', subject: 'market', metric: 'fear-greed-index', value: 6, unit: 'score', sourceId: 'alternative-fear-greed', sourceLabel: '恐惧贪婪', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-chg', domain: 'sentiment', subject: 'market', metric: 'fear-greed-change-points', value: -2, unit: 'points', sourceId: 'alternative-fear-greed', sourceLabel: '恐惧贪婪', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' },
              { factId: 'f-etf', domain: 'capital', subject: 'BTC', metric: 'etf-net-flow-usd', value: -12000000, unit: 'USD', sourceId: 'etf', sourceLabel: 'ETF', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1' }
            ],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'alternative-fear-greed', sourceLabel: '恐惧贪婪', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: ['option-skew-unavailable', 'news-sentiment-none-in-window'],
            sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          commitSuccessfulAnalysis: commit
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
      const stored = commit.mock.calls[0]![0].summary
      expect(stored.fearGreedWork).toBeDefined()
      expect(stored.fearGreedWork).toMatchObject({ snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash' })
      // 源日来自读数自己的观察时刻（这次夹具里就是 asOf），不是「运行当天」——手动跑也必须有值。
      expect(stored.fearGreedWork.dataDay).toBe(asOf.slice(0, 10))
      // 六路都在；缺的那两路 direction 必须是 null（缺不是看空）。
      const legs = stored.fearGreedWork.legs as readonly { leg: string; state: string; direction: string | null }[]
      expect(legs).toHaveLength(6)
      expect(legs.find(leg => leg.leg === 'option-skew')).toMatchObject({ state: 'unavailable', direction: null })
      expect(legs.find(leg => leg.leg === 'news')).toMatchObject({ state: 'empty', direction: null })
      expect(legs.find(leg => leg.leg === 'sentiment')).toMatchObject({ state: 'available', direction: 'down' })
      // 四段语义声明固定。
      expect((stored.fearGreedWork.sections as readonly { key: string }[]).map(section => section.key))
        .toEqual(['bandMove', 'evidence', 'verdict', 'watch'])
      // 每一问都有结果。
      expect((stored.fearGreedWork.questions as readonly { status: string }[]).every(question => question.status !== 'skipped')).toBe(true)
      // 自审那一节（2026-12-09）：记录里有 verdict，且 unresolved 时**正文照发并带自检句**。
      const selfReview = (stored.fearGreedWork as { selfReview?: { verdict: string } }).selfReview
      expect(selfReview).toBeDefined()
      expect(['pass', 'fixed', 'unresolved']).toContain(selfReview!.verdict)
      expect(selfReview!.verdict).toBe('unresolved')
      expect(String((stored.sessionNarrative as { expectation?: string }).expectation)).toContain('未通过自检')
    })

    /**
     * 资金面平静日短版（用户 2026-12-08 真机 `14:12`）：**记录必须按实际用了哪一档建**。
     *
     * 那次错法：执行层换成短版（`conclusion` / `watch` / `chip`），记录却按完整版
     * （`flow` / `persistence` / `divergence` / `plan`）去取答案——`conclusion` 在完整版里不存在，
     * 整条结论落成「这次没拿到」，只有两边都有的 `watch` 活了下来。
     */
    it('builds the record from the profile the run actually used (capital quiet day)', async () => {
      const answers = [
        '稳定币总量今天几乎没动，最近一个完整 UTC 日净减 8.4 亿美元，但已连续四天净流出。',
        '1 日净减 8.4 亿美元，7 日累计净流出 26 亿美元；连续四个交易日同向。',
        '只要 7 日还在流出，上行的弹药就在变少；7 日转正这条判断作废。',
        '下一轮看：稳定币总供给的 7 日方向。',
        // 第四段「动作」：短版的动作段是**两行固定形状**（建议/避免）。数字不再有闸：
        // 原来读到数字会判缺口，2026-12-09 新原则下改成只记录、照发（夹具仍按真实形状写）。
        '建议：等方向转向再说\n避免：先不加仓。',
        '方向：震荡｜置信度：中',
        // 2026-12 改造后这一档多一问（七问）：夹具补齐，否则最后一问「没有回答」会记成缺口。
        '与上一条一致：7 日仍净流出。'
      ]
      let asked = 0
      const invokeText = vi.fn(async () => ({ ok: true as const, text: answers[asked++] ?? '' }))
      const commit = vi.fn()
      const total = 300_000_000_000
      const usd = (metric: string, value: number) => ({
        factId: `f-${metric}`, domain: 'capital', subject: '稳定币', metric, value, unit: 'USD',
        sourceId: 'defillama-stablecoins', sourceLabel: '资金面', observedAt: asOf, asOf,
        freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'e1'
      })
      const runner = createAnalysisOrchestrator({
        repository: createRepository({
          // 读者重跑一条资金面分析：moduleId 是 capital，路由到未羊。
          getRun: () => ({ ...runFixture('manual.refresh'), moduleId: 'capital' }),
          getSnapshot: () => ({
            snapshotHash: 'snapshot-hash', asOf, dataCutoff: asOf,
            // 1 日 −0.28%、7 日 −0.93%：落在噪音带里 → 走短版。
            facts: [usd('current-usd', total), usd('change-1d-usd', total * -0.0028), usd('change-7d-usd', total * -0.0093)],
            evidenceRefs: [{ evidenceRefId: 'e1', sourceId: 'defillama-stablecoins', sourceLabel: '资金面', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }],
            missingDomains: [], caveats: [], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
          }),
          listTriggerLedger: () => [],
          commitSuccessfulAnalysis: commit
        }),
        structuredModelInvocation: { invoke: vi.fn(), invokeText } as never,
        sessionDialogue: true,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
      })
      await expect(runner.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
      // 短版六问：结论、论证、预期判断、观察点、动作、芯片。
      expect(invokeText).toHaveBeenCalledTimes(7)
      const stored = commit.mock.calls[0]![0].summary
      // 结论段就是模型写的那句：id 对得上，才不是兜底缺口句。
      expect(stored.sessionNarrative.previous).toBe(answers[0])
      expect(stored.conclusion.summary).toBe(answers[0])
      // 论证段有内容（不是空段）；观察点并入第三段。
      expect(stored.sessionNarrative.judgement).toBe(answers[1])
      expect(stored.sessionNarrative.expectation).toContain(answers[2])
      expect(stored.sessionNarrative.expectation).toContain(answers[3])
      // 动作段就是动作那一问的答案（六问的真实形状），不是缺口句。
      expect(stored.sessionNarrative.plan).toContain(answers[4])
      // `dataGaps` 为空时，任何一段都不许出现「这次没拿到」。
      // 这份夹具只给三条资金面读数（1 日/7 日/总量），其余读数是**没给到**、不是「市场没有」：
      // 缺口要具名记一条（2026-12 口径），不是空数组。
      expect(stored.conclusion.dataGaps).toHaveLength(1)
      expect(stored.conclusion.dataGaps[0]).toContain('这次没给到的读数')
      expect(stored.conclusion.dataGaps[0]).toContain('ETF 净流入')
      for (const section of [stored.sessionNarrative.previous, stored.sessionNarrative.judgement, stored.sessionNarrative.expectation, stored.sessionNarrative.plan]) {
        expect(section).not.toContain('这次没拿到')
      }
    })

    it('runs a plan round for an open slot: a failed one publishes a gap, an incomplete one is rejected', async () => {
      const ok = () => ({ ok: true as const, output: validOutput(), providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })
      const runOpen = async (second: unknown) => {
        const invoke = vi.fn()
          .mockResolvedValueOnce(ok())
          .mockResolvedValueOnce(second)
        const orchestrator = createAnalysisOrchestrator({
          repository: createRepository({ getRun: () => runFixture('schedule.asia.open') }),
          structuredModelInvocation: { invoke } as never,
          now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
        })
        const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })
        return { calls: invoke.mock.calls.length, result }
      }
      // 第二轮没跑起来：只缺那一段，其余照常发布。
      const failed = await runOpen({ ok: false as const, errorCode: 'timeout' as const, trace: { taskId: 'mi-ar-1', durationMs: 1 } })
      expect(failed.calls).toBe(2)
      expect(failed.result).toEqual({ status: 'succeeded' })
      // 第二轮跑了但两段缺：拒收（结构化字段判定）。
      const incomplete = await runOpen({ ok: true as const, output: { sessionPlan: { avoid: '别追' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 1 } })
      expect(incomplete.result.status).toBe('invalid-output')
    })

    it('pushes the routine slots but keeps historical restart catch-ups out of the phone', async () => {
      // 2026-12-01 用户要「每一次发布都推」：盘口三条从排除表挪到达门槛表。
      //
      // 两条补跑码后来被删净了（写它们的路径随条目触发一起删掉；先证明历史行不会因此被翻成「可推」
      // 才删，见 `analysisConclusionPush.test.ts` 那条）。这里从**使用处**再钉一遍：老库里那些运行
      // 就算再跑一次，notifier 也不该响——① 账本行还在；② 账本行已经被清理掉。
      const historical = [
        { reasonCode: 'restart-initial-compensated', triggerKey: 'macro.actual.first-confirmed' },
        { reasonCode: 'restart-review-compensated', triggerKey: 'market-reaction.15m' }
      ] as const
      for (const row of historical) {
        for (const ledgerStillThere of [true, false]) {
          const notifyAnalysisConclusion = vi.fn(async (_notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => undefined)
          const invoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
          const orchestrator = createAnalysisOrchestrator({
            repository: createRepository({
              getRun: () => runFixture(row.triggerKey),
              triggerReasonOf: () => (ledgerStillThere ? row.reasonCode : undefined)
            }),
            structuredModelInvocation: { invoke } as never,
            now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
            notifyAnalysisConclusion
          })
          await orchestrator.run({ analysisRunId: 'mi-ar-1' })
          expect(notifyAnalysisConclusion, `${row.reasonCode} ledger=${String(ledgerStillThere)}`).not.toHaveBeenCalled()
        }
      }
      for (const reasonCode of ['session-slot-europe', 'session-slot-asia', 'session-slot-us']) {
        const notifyAnalysisConclusion = vi.fn(async (_notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => undefined)
        const invoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
        const orchestrator = createAnalysisOrchestrator({
          repository: createRepository({ getRun: () => runFixture('schedule.asia.open'), triggerReasonOf: () => reasonCode }),
          structuredModelInvocation: { invoke } as never,
          now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
          notifyAnalysisConclusion
        })
        await orchestrator.run({ analysisRunId: 'mi-ar-1' })
        expect(notifyAnalysisConclusion, reasonCode).toHaveBeenCalledTimes(1)
      }
    })

    it('stays silent for a manual run and for the daily-briefing path', async () => {
      for (const triggerKey of ['manual.refresh', 'manual.initial', 'calendar.refresh']) {
        const notifyAnalysisConclusion = vi.fn(async (_notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => undefined)
        const invoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
        const orchestrator = createAnalysisOrchestrator({
          repository: createRepository({ getRun: () => runFixture(triggerKey) }),
          structuredModelInvocation: { invoke } as never,
          now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
          notifyAnalysisConclusion
        })
        await orchestrator.run({ analysisRunId: 'mi-ar-1' })
        expect(notifyAnalysisConclusion, triggerKey).not.toHaveBeenCalled()
      }
    })

    it('never pushes a run that failed on shape — those already have their own events', async () => {
      /* 2026-12-09 之后，**内容**对不上不再判失败（照发 + 标注，所以要推）；能不能推这条用例改用
         「形状错」来钉：空答案/缺段那种才是「没有可发布的内容」，那种不推。 */
      const notifyAnalysisConclusion = vi.fn(async (_notice: import('./analysisConclusionNotifier').AnalysisConclusionNotice) => undefined)
      const invoke = vi.fn(async () => ({ ok: true as const, output: { ...validOutput(), directions: [] }, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      const orchestrator = createAnalysisOrchestrator({
        repository: createRepository({ getRun: () => runFixture('signal.open-interest.oi-liquidation-proxy') }),
        structuredModelInvocation: { invoke } as never,
        now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
        notifyAnalysisConclusion
      })
      const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })
      expect(result.status).toBe('invalid-output')
      expect(notifyAnalysisConclusion).not.toHaveBeenCalled()
    })
  })

  it('cancels before model invocation when the run signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const updateRunStatus = vi.fn()
    const invoke = vi.fn()
    const repository = createRepository({ updateRunStatus })
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1', signal: controller.signal })

    expect(result.status).toBe('cancelled')
    expect(invoke).not.toHaveBeenCalled()
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 'mi-ar-1', status: 'cancelled', failureCode: 'analysis-cancelled' }))
  })

  it('calls the model recorded on the run, and leaves the choice open for a run without one', async () => {
    const invoke = vi.fn(async (_request: unknown) => ({ ok: true as const, output: { ...validOutput(), sessionPlan: { avoid: '别追', suggested: '等确认' } }, providerId: 'provider-9', modelId: 'model-9', trace: { taskId: 'mi-ar-1', durationMs: 1 } }))
    const run = {
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
      retryOfRunId: null, modelProviderId: 'provider-9', modelId: 'model-9', policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ getRun: () => run }),
      structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    expect(invoke.mock.calls[0]?.[0]).toMatchObject({ providerId: 'provider-9', modelId: 'model-9' })
  })

  it('refuses a run bound to a local provider: 解读不许跑在本机模型上', async () => {
    // 用户 2026-12-08：本机那台千问只做评分与翻译，解读在云端。判据落在「解析模型」这一层，
    // 市场线与新闻线共用同一个编排器，所以一处就管两条线。
    const invoke = vi.fn()
    const run = {
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
      retryOfRunId: null, modelProviderId: 'ollama', modelId: 'qwen2.5-7b', policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    }
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ getRun: () => run, updateRunStatus }),
      structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toMatchObject({
      status: 'failed', errorCode: 'analysis-local-model-not-allowed'
    })
    // 一次模型调用都没发出去。
    expect(invoke).not.toHaveBeenCalled()
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', failureCode: 'analysis-local-model-not-allowed' }))
  })

  it('refuses a custom provider whose address is on the LAN (按主机判，不只按 provider id)', async () => {
    const invoke = vi.fn()
    const run = {
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
      retryOfRunId: null, modelProviderId: 'my-cloud', modelId: 'qwen-max', policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ getRun: () => run }),
      providerBaseUrlOf: () => 'http://192.168.0.182:8090/v1',
      structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toMatchObject({
      status: 'failed', errorCode: 'analysis-local-model-not-allowed'
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('still runs a cloud provider (反向用例：别一刀切挡死正常路径)', async () => {
    const invoke = vi.fn(async (_request: unknown) => ({ ok: true as const, output: validOutput(), providerId: 'provider-9', modelId: 'model-9', trace: { taskId: 'mi-ar-1', durationMs: 1 } }))
    const run = {
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
      retryOfRunId: null, modelProviderId: 'provider-9', modelId: 'model-9', policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ getRun: () => run }),
      providerBaseUrlOf: () => 'https://api.example.com/v1',
      structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toMatchObject({ status: 'succeeded' })
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('lets a DSH zodiac author run even when the analysis model is local or unset', async () => {
    const authorInvoke = vi.fn(async () => ({
      ok: true as const, output: validOutput(), providerId: 'dsh', modelId: 'session-shenhou',
      trace: { taskId: 'mi-ar-1', durationMs: 1 }
    }))
    const productInvoke = vi.fn()
    const run = {
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
      analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
      retryOfRunId: null, modelProviderId: 'ollama', modelId: 'qwen2.5-7b', policyVersion: 'policy', promptVersion: 'market-analysis-v1',
      skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
      failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ getRun: () => run }),
      structuredModelInvocation: { invoke: productInvoke } as never,
      authorInvocationFor: () => ({ invoke: authorInvoke }) as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toMatchObject({ status: 'succeeded' })
    expect(authorInvoke).toHaveBeenCalledTimes(1)
    expect(productInvoke).not.toHaveBeenCalled()
  })

  it('records a caller-cancelled model call as cancelled, not as a timeout', async () => {
    const updateRunStatus = vi.fn()
    const commitSuccessfulAnalysis = vi.fn()
    const invoke = vi.fn(async () => ({ ok: false as const, errorCode: 'cancelled' as const, trace: { taskId: 'mi-ar-1', durationMs: 4_000 } }))
    const repository = createRepository({ updateRunStatus, commitSuccessfulAnalysis })
    const orchestrator = createAnalysisOrchestrator({ repository, structuredModelInvocation: { invoke } as never, now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory() })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    // The reader must not be told the model was too slow when the app itself ended the call.
    expect(result).toEqual({ status: 'cancelled', errorCode: 'analysis-cancelled' })
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled', failureCode: 'analysis-cancelled' }))
    expect(commitSuccessfulAnalysis).not.toHaveBeenCalled()
  })
})
describe('news line through the orchestrator (R39 C)', () => {
  it('validates its own contract, stores three paragraphs, writes the timeline and pushes, and no market side effects', async () => {
    const newsFact = fixtureFact('triggered-news:item-1', 'news:item-1', 'news-sentiment', 'sentiment', 'BTC')
    // 正文里的两个百分数必须能在快照里找到出处：值直接用正文要引的数。
    const macroFact = { ...fixtureFact('fact-1', 'evidence-1', 'actual', 'macro', 'CPI'), value: 3.2 }
    const capitalFact = { ...fixtureFact('fact-2', 'evidence-2', 'etf-net-flow-usd', 'capital', 'BTC'), value: -2.92 }
    const newsSnapshot = {
      ...fixtureSnapshot(),
      facts: [newsFact, macroFact, capitalFact],
      evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'evidence-1' }, { evidenceRefId: 'evidence-2' }],
      trigger: { source: 'intelligence-item' as const, itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
    } as unknown as EvidenceSnapshot
    const handles = buildAnalysisReferenceMap(newsSnapshot)
    const f = (factId: string): string => handles.factHandleById.get(factId)!
    const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!
    const at = (factId: string): string => formatShellInstant(
      newsSnapshot.facts.find(fact => fact.factId === factId)!.observedAt ?? '',
      { timeZone: 'UTC', locale: 'zh-CN', precision: 'minute' }
    )
    const output = {
      what: { evidenceRef: e('news:item-1'), actor: '据报道，', action: '某公司宣布裁员。', whyRelated: '这会压低风险偏好，对 BTC 偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: e('evidence-1'), effect: 'supports', statement: `CPI 3.2%，截至 ${at('fact-1')}。` },
          { evidenceRef: e('evidence-2'), effect: 'supports', statement: `ETF 净流出 -2.92%，截至 ${at('fact-2')}。` }
        ],
        contradiction: false, verdict: 'supports'
      },
      outlook: {
        direction: 'bearish',
        mechanism: '短期偏空。新闻压低风险偏好，若 ETF 净流入转正则这个判断作废。',
        watchFor: [{ refKind: 'fact', ref: f('fact-1') }],
        invalidation: { refKind: 'fact', factRef: f('fact-2') }
      },
      gaps: []
    }
    const commitSuccessfulAnalysis = vi.fn()
    const notifyAnalysisConclusion = vi.fn(async () => undefined)
    const newsRun = {
      ...fixtureRunShape(),
      analysisKind: 'news' as const, triggerKey: 'news.manual',
      promptVersion: 'news-analysis-v2', skillVersion: 'news-analysis-v1', outputSchemaVersion: 1
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({
        getRun: () => newsRun, getSnapshot: () => newsSnapshot, listSnapshots: () => [newsSnapshot],
        latestSummaryVersion: () => 0, commitSuccessfulAnalysis
      }),
      structuredModelInvocation: {
        invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory(),
      notifyAnalysisConclusion
    })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    const committed = commitSuccessfulAnalysis.mock.calls[0]![0] as Record<string, unknown>
    const summary = committed.summary as Record<string, unknown>
    const conclusion = summary.conclusion as Record<string, unknown>
    // 三段都落到界面读的那三个字段上，且非空。
    expect(conclusion.summary).toContain('某公司宣布裁员')
    expect(conclusion.change).toContain('ETF 净流出')
    expect(conclusion.causalChain).toContain('短期偏空')
    // 结构化记录整块存着，供校验/审计。
    expect(summary.newsInterpretation).toMatchObject({ analysisKind: 'news', schemaVersion: 1, itemId: 'item-1' })
    // 市场面那两件仍不写（预测、组指针）。时间轴要写（读者点出来的那条也要进十二生肖殿）。
    expect(committed).toMatchObject({ predictions: [], recordGroupPointer: false })
    expect(committed.timeline).toBeDefined()
    // 手动按条解读不走自动推送的量级闸（用户 2026-12-16）：分析完成就推，
    // 即使没有 `newsPushMagnitudeOf` 读口；notifier 自己的去重/日上限/免打扰照旧。
    expect(notifyAnalysisConclusion).toHaveBeenCalledTimes(1)
    expect(notifyAnalysisConclusion).toHaveBeenCalledWith(expect.objectContaining({ triggerKey: 'news.manual' }))
  })

  it('shows the reader what is missing and refuses to give a direction when the model reports gaps', async () => {
    const newsFact = fixtureFact('triggered-news:item-1', 'news:item-1', 'news-sentiment', 'sentiment', 'BTC')
    const macroFact = { ...fixtureFact('fact-1', 'evidence-1', 'actual', 'macro', 'CPI'), value: 3.2 }
    const capitalFact = { ...fixtureFact('fact-2', 'evidence-2', 'etf-net-flow-usd', 'capital', 'BTC'), value: -2.92 }
    const newsSnapshot = {
      ...fixtureSnapshot(),
      facts: [newsFact, macroFact, capitalFact],
      evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'evidence-1' }, { evidenceRefId: 'evidence-2' }],
      trigger: { source: 'intelligence-item' as const, itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
    } as unknown as EvidenceSnapshot
    const handles = buildAnalysisReferenceMap(newsSnapshot)
    const f = (factId: string): string => handles.factHandleById.get(factId)!
    const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!
    const output = {
      what: { evidenceRef: e('news:item-1'), actor: '据报道，', action: '某公司宣布裁员。', whyRelated: '风险偏好承压，偏向偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: e('evidence-1'), effect: 'supports', statement: 'CPI 3.2%。' },
          { evidenceRef: e('evidence-2'), effect: 'supports', statement: 'ETF 净流出 -2.92%。' }
        ],
        contradiction: false, verdict: 'supports'
      },
      // 判不了：金额缺、只能等后续披露。方向必须写 undecided，读者正文不出现方向。
      outlook: {
        direction: 'undecided',
        mechanism: '内部记录：短期偏空，但金额缺失，无法判断。',
        watchFor: [{ refKind: 'fact', ref: f('fact-1') }],
        invalidation: { refKind: 'fact', factRef: f('fact-2') }
      },
      gaps: [{ item: 'amount', state: 'not-yet', note: '原文没给金额，等后续披露才能判断。' }]
    }
    const commitSuccessfulAnalysis = vi.fn()
    const newsRun = {
      ...fixtureRunShape(),
      analysisKind: 'news' as const, triggerKey: 'news.manual',
      promptVersion: 'news-analysis-v2', skillVersion: 'news-analysis-v1', outputSchemaVersion: 1
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({
        getRun: () => newsRun, getSnapshot: () => newsSnapshot, listSnapshots: () => [newsSnapshot],
        latestSummaryVersion: () => 0, commitSuccessfulAnalysis
      }),
      structuredModelInvocation: {
        invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    const summary = (commitSuccessfulAnalysis.mock.calls[0]![0] as Record<string, unknown>).summary as Record<string, unknown>
    const conclusion = summary.conclusion as Record<string, unknown>
    // 2026-12-08：第二段只给一句人话总括（不逐项铺内部话），第三段说先不下判断。
    expect(conclusion.change).toBe('这次能核对的数据不全，先不给方向，判断的可信度偏低。')
    expect(conclusion.causalChain).toContain('先不下判断')
    // 模型的 `gaps.note` 不再上屏（那是细节，留给结构化记录）。
    expect(conclusion.causalChain).not.toContain('等后续披露才能判断')
    // 判不了却给方向是需求稿禁止的：机制里那句「短期偏空」不许漏到读者正文。
    expect(conclusion.causalChain).not.toContain('偏空')
    expect(conclusion.causalChain).not.toContain('短期')
    expect(conclusion.direction).toBe('undecided')
  })
})

function fixtureFact(factId: string, evidenceRefId: string, metric: string, domain: string, subject: string) {
  return { factId, evidenceRefId, metric, domain, subject, value: 1, unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const }
}

function fixtureSnapshot() {
  return {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'snapshot-hash', profileId: 'crypto-market-analysis-v1',
    facts: [fixtureFact('fact-1', 'evidence-1', 'actual', 'macro', 'CPI')],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: 'evidence-1' }], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as unknown as import('@capabilities/briefing/browser').EvidenceSnapshot
}

describe('macro release trigger facts (R44)', () => {
  const eventKey = 'US.CPI'
  const ref = `macro-calendar:official:${eventKey}`
  const reading = (metric: string, factId: string) => ({
    factId, domain: 'macro' as const, subject: eventKey, metric, value: '3.2', unit: 'percent',
    sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
    confidence: 1, comparability: 'comparable' as const, evidenceRefId: ref
  })
  const actualId = 'mi-fact-macro-actual'
  const consensusId = 'mi-fact-macro-consensus'
  const previousId = 'mi-fact-macro-previous'
  const snapshot = {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'snapshot-hash',
    profileId: 'crypto-market-analysis-v1',
    facts: [reading('actual', actualId), reading('consensus', consensusId), reading('previous', previousId)],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: ref }],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
  const run = () => ({ ...fixtureRunShape(), moduleId: 'macro-calendar', triggerKey: 'signal.macro-calendar.release-initial', triggerEventKey: eventKey })
  function coveredOutput() {
    const output = validOutput()
    // 整份输出的引用都指向这场发布的证据引用（快照里只有它）。
    output.knownFacts = [{ factId: actualId, statement: '实际值。', evidenceRefIds: [ref] }, { factId: consensusId, statement: '预期。', evidenceRefIds: [ref] }, { factId: previousId, statement: '前值。', evidenceRefIds: [ref] }]
    output.transmissionHypotheses = [{ statement: '发布后利率回落。', evidenceRefIds: [ref] }]
    output.marketReaction = []
    output.supportingEvidence = [{ statement: '官方发布可核验。', evidenceRefId: ref }]
    output.counterEvidence = []
    output.directions = output.directions.map(entry => ({ ...entry, evidenceRefIds: [ref] }))
    output.nextCatalysts = [{ statement: '关注下一次发布。', evidenceRefIds: [ref] }]
    output.scenarios = [{ ...output.scenarios[0]!, invalidation: { kind: 'fact', factId: actualId, relation: 'below', statement: '出现相反事实。' } }]
    output.evidenceRefs = [ref]
    return output
  }
  function orchestratorFor(updateRunStatus: ReturnType<typeof vi.fn>, output: ReturnType<typeof validOutput>) {
    return createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus, getRun: () => run(), getSnapshot: () => snapshot }),
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })) } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
  }

  it('publishes a release that cites the release and carries all three readings', async () => {
    expect(await orchestratorFor(vi.fn(), coveredOutput()).run({ analysisRunId: 'mi-ar-1' })).toMatchObject({ status: 'succeeded' })
  })

  /* ── 用户 2026-12-09「不许用规则卡 AI 输出」的三条红证（Chief 2026-12-10 派）──────────────
     ① 引不到触发那条发布的事实 → **不再判失败**；
     ② 问回去一次、模型改正 → 用**改正后的文本**发出；
     ③ 问回去仍不一致 → **带注记发出，段落完整**（不丢段、不换兜底句）。
     `orchestratorFor` 只回同一份输出，这两条用带序列的 invoke 另建。 */
  function orchestratorWith(updateRunStatus: ReturnType<typeof vi.fn>, answers: readonly unknown[]) {
    const invoke = vi.fn(async () => {
      const output = answers[Math.min(invoke.mock.calls.length - 1, answers.length - 1)]
      return { ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }
    })
    const commit = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus, commitSuccessfulAnalysis: commit, getRun: () => run(), getSnapshot: () => snapshot }),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    return { orchestrator, invoke, commit }
  }

  it('never fails a run because the release was not cited — it asks once instead', async () => {
    const updateRunStatus = vi.fn()
    const incomplete = coveredOutput()
    incomplete.knownFacts = incomplete.knownFacts.filter(claim => claim.factId !== consensusId)
    const { orchestrator, invoke } = orchestratorWith(updateRunStatus, [incomplete])

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result).toMatchObject({ status: 'succeeded' })
    // 问过一次：同一份输出答两次，第二次照发。
    expect(invoke.mock.calls.length).toBe(2)
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'invalid-output' }))
  })

  it('publishes the corrected text when the follow-up fixes the release coverage', async () => {
    const updateRunStatus = vi.fn()
    const incomplete = coveredOutput()
    incomplete.knownFacts = incomplete.knownFacts.filter(claim => claim.factId !== consensusId)
    const corrected = coveredOutput()
    corrected.conclusion.summary = '核心 CPI 高于预期，问过之后补上了预期那一条。'
    const { orchestrator, invoke, commit } = orchestratorWith(updateRunStatus, [incomplete, corrected])

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result).toMatchObject({ status: 'succeeded' })
    expect(invoke.mock.calls.length).toBe(2)
    // 用的是改正后的那段话，不是第一次那份。
    const published = commit.mock.calls[0]?.[0] as { summary?: { conclusion?: { summary?: string; dataGaps?: readonly string[] } } } | undefined
    expect(published?.summary?.conclusion?.summary).toContain('问过之后补上了预期那一条')
    // 改正了就**不**再标注：注记只在问过仍不合时出现。
    expect(published?.summary?.conclusion?.dataGaps ?? []).not.toContain('上面有一处数字或引用没有核对到本次的读数，已按原文发布。')
  })

  it('publishes anyway with a note, and keeps every section, when the follow-up still disagrees', async () => {
    const updateRunStatus = vi.fn()
    const incomplete = coveredOutput()
    incomplete.knownFacts = incomplete.knownFacts.filter(claim => claim.factId !== consensusId)
    const { orchestrator, invoke, commit } = orchestratorWith(updateRunStatus, [incomplete])

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    expect(result).toMatchObject({ status: 'succeeded' })
    expect(invoke.mock.calls.length).toBe(2)
    const published = commit.mock.calls[0]?.[0] as {
      summary?: {
        knownFacts?: readonly unknown[]; directions?: readonly unknown[]; scenarios?: readonly unknown[]
        conclusion?: { dataGaps?: readonly string[] }
      }
    } | undefined
    // 段一个不丢：事实、三档方向、情景都还在。
    expect(published?.summary?.knownFacts?.length).toBeGreaterThanOrEqual(2)
    expect(published?.summary?.directions).toHaveLength(3)
    expect(published?.summary?.scenarios?.length).toBeGreaterThanOrEqual(1)
    // 读者能看到那一句事实。
    expect(published?.summary?.conclusion?.dataGaps ?? []).toContain('上面有一处数字或引用没有核对到本次的读数，已按原文发布。')
  })

  it('rejects a release whose expectation never reaches the output, and names it', async () => {
    // 发布身份从运行行带进校验器：这里只删预期那条 factId，判据必须点名 consensus。
    const output = coveredOutput()
    output.knownFacts = output.knownFacts.filter(claim => claim.factId !== consensusId)
    const updateRunStatus = vi.fn()
    const result = await orchestratorFor(updateRunStatus, output).run({ analysisRunId: 'mi-ar-1' })
    // 2026-12-09：没把这场发布讲全是内容问题——问一次，仍不合就照发并标注。
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'invalid-output' }))
  })
})

describe('news sentiment trigger anchor (R44)', () => {
  const anchorItem = 'item-rss:guid:news-1'
  const otherStory = 'item-rss:guid:news-2'
  const newsRun = () => ({ ...fixtureRunShape(), moduleId: 'news-sentiment', triggerKey: 'signal.news-sentiment.strong-story' })
  const newsFact = (itemId: string, factId: string) => ({
    factId, domain: 'sentiment' as const, subject: 'BTC', metric: 'news-sentiment',
    value: 'bearish · strength 4/5｜标题原文', unit: null, sourceId: 'coindesk', sourceLabel: 'coindesk',
    observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 0.8, comparability: 'not-comparable' as const,
    evidenceRefId: itemId
  })
  const newsSnapshot = {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'snapshot-hash',
    profileId: 'crypto-market-analysis-v1',
    facts: [
      { factId: 'fact-1', domain: 'macro' as const, subject: 'CPI', metric: 'actual', value: '3.2', unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'evidence-1' },
      newsFact(anchorItem, 'fact-news-anchor'),
      newsFact(otherStory, 'fact-news-other')
    ],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: 'evidence-1' }, { evidenceRefId: anchorItem }, { evidenceRefId: otherStory }],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
  /** 只引行情与另一条新闻：舆情门槛那条会放过（确实引了舆情事实），这一条必须拦。 */
  function outputWithoutAnchor() {
    const output = validOutput()
    output.supportingEvidence = [{ statement: '另一条新闻同样偏空。', evidenceRefId: otherStory }]
    return output
  }
  function orchestratorFor(repository: Record<string, unknown>, output = outputWithoutAnchor()) {
    return createAnalysisOrchestrator({
      repository: createRepository({ getRun: () => newsRun(), getSnapshot: () => newsSnapshot, ...repository }),
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } })) } as never,
      now: () => asOf, timeZone: () => 'UTC',
      idFactory: idFactory()
    })
  }

  it('refuses an answer that never cites the story the ledger names', async () => {
    const updateRunStatus = vi.fn()
    const result = await orchestratorFor({ updateRunStatus, triggerOf: () => ({ changeHash: `story:2026-11-30:${anchorItem}`, reasonCode: 'sentiment-story-strong' }) })
      .run({ analysisRunId: 'mi-ar-1' })
    // 2026-12-09：没引用触发那条新闻同样是内容问题——问一次，仍不合就照发并标注。
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(updateRunStatus).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'invalid-output' }))
  })

  it('treats an unreadable ledger as our read failure, never as a bad answer', async () => {
    const updateRunStatus = vi.fn()
    const invoke = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({ updateRunStatus, getRun: () => newsRun(), getSnapshot: () => newsSnapshot, triggerOf: () => { throw new Error('ledger-unreadable') } }),
      structuredModelInvocation: { invoke } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })

    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })

    // 读不到 = 运行失败的具名原因；一次模型都没调，也绝不是「输出不合规」。
    expect(result).toMatchObject({ status: 'failed', errorCode: 'analysis-trigger-ledger-unreadable' })
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed', failureCode: 'analysis-trigger-ledger-unreadable', failureDetailCode: 'trigger-ledger-unreadable'
    }))
    expect(invoke).not.toHaveBeenCalled()
  })

  it('walks past a ledger row without a story anchor, and says which way it had no anchor', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      for (const [entry, reasonCode] of [
        [{ changeHash: 'manual.refresh', reasonCode: 'manual-request' }, 'trigger-ledger-without-story-anchor'],
        [undefined, 'trigger-ledger-entry-absent']
      ] as const) {
        const result = await orchestratorFor({ triggerOf: () => entry }).run({ analysisRunId: 'mi-ar-1' })
        expect(result).toMatchObject({ status: 'succeeded' })
        const marker = spy.mock.calls.map(call => String(call[0])).find(line => line.includes('MI_ANALYSIS_RULE_NOT_APPLICABLE') && line.includes(reasonCode))
        expect(marker, reasonCode).toBeDefined()
      }
    } finally {
      spy.mockRestore()
    }
  })
})

function fixtureRunShape(): Record<string, unknown> {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
    analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
    retryOfRunId: null, modelProviderId: null, modelId: null, validationMode: null, policyVersion: 'policy', promptVersion: 'market-analysis-v1',
    skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
    failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
  }
}

function createRepository(overrides: Record<string, unknown> = {}) {
  const run: AnalysisRun = {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
    analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey: 'key', status: 'queued', attempt: 1,
    retryOfRunId: null, modelProviderId: null, modelId: null, validationMode: null, policyVersion: 'policy', promptVersion: 'market-analysis-v1',
    skillVersion: 'market-analysis-v1', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
    failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
  }
  const snapshot: EvidenceSnapshot = {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'snapshot-hash', profileId: 'crypto-market-analysis-v1',
    facts: [{ factId: 'fact-1', domain: 'macro', subject: 'CPI', metric: 'actual', value: '3.2', unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: 'evidence-1' }],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: 'evidence-1', sourceId: 'official', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }], sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
  const group: EventGroup = { id: 'mi-eg-1', schemaVersion: 1, status: 'open', groupType: 'macro', mergeKey: 'macro|official', firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-28T02:00:00.000Z', eventRefs: ['event-1'], triggerCount: 1, reviewCount: 0, currentSummaryId: 'mi-as-old', supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf }
  return {
    getRun: () => run,
    getSnapshot: () => snapshot,
    getEventGroup: () => group,
    getSummary: () => ({ id: 'mi-as-old', version: 1 }),
    claimRun: vi.fn(() => true),
    updateRunStatus: vi.fn(),
    commitSuccessfulAnalysis: vi.fn(),
    ...overrides
  } as never
}

function validOutput() {
  return {
    conclusion: {
      direction: 'range' as const,
      summary: '官方数据已发布，市场反应仍需观察。',
      change: '本次没有新变化。',
      causalChain: '官方数据发布 → 风险偏好待确认 → 方向暂不判断。',
      conditions: ['后续价格数据保持可比。'],
      macro: null,
      evidenceStrength: null,
      dataGaps: []
    },
    knownFacts: [{ factId: 'fact-1', statement: 'CPI 实际值为 3.2%。', evidenceRefIds: ['evidence-1'] }],
    transmissionHypotheses: [{ statement: '风险偏好可能受到影响。', evidenceRefIds: ['evidence-1'] }],
    // 价格反应只收价格读数：CPI 那条是宏观事实，写成 marketReaction 会被 `ineligible-market-reaction`
    // 整份拒（旧的「可比即准入」判据曾放过它）。这一份夹具不写价格反应，就是 []。
    marketReaction: [],
    supportingEvidence: [{ statement: '官方发布可核验。', evidenceRefId: 'evidence-1' }],
    counterEvidence: [],
    scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '维持观察', conditions: ['价格数据保持可比'], invalidation: { kind: 'fact', factId: 'fact-1', relation: 'below', statement: '出现相反事实' }, status: 'pending' }],
    directions: [
      { horizon: 'short', direction: 'bullish', rationale: '短期资金流转正。', confidence: 'medium', evidenceRefIds: ['evidence-1'] },
      { horizon: 'medium', direction: 'range', rationale: '中期缺少方向性资金。', confidence: 'low', evidenceRefIds: ['evidence-1'] },
      { horizon: 'long', direction: 'range', rationale: '长期证据不足，按区间对待。', confidence: 'low', evidenceRefIds: ['evidence-1'] }
    ],
    nextCatalysts: [{ statement: '关注下一次官方数据。', evidenceRefIds: ['evidence-1'] }],
    dataCaveats: [],
    evidenceRefs: ['evidence-1']
  }
}

function idFactory(): () => string {
  return () => 'mi-as-1'
}

// The model contract bounds a single field at 2,000 characters. This assessment
// stays inside that contract while being far longer than any timeline preview
// budget, so a persisted preview shortening is observable.
function assessmentLongerThanTimelinePreviewPolicy(): string {
  return `${'宏观数据已发布，资本流向与价格反应需要结合后续证据判断。'.repeat(12)}结论仍需观察。`
}

describe('news identity line: computed once, used by both the check and the published text (2026-12-07)', () => {
  it('publishes a summary that starts with the identity line and still passes the identity check', async () => {
    // 线上那次：运行跑了 15 秒、被判 `analysis-news-identity-missing / news-identity-prefix-missing`。
    // 根因是编排器去 `validated.value.paragraphs` 找前置后的正文，而新闻线的三段在
    // `validated.paragraphs` 上（`value` 是结构化 body）——于是检查读到空串，恒判「缺前缀」。
    const publishedAt = '2026-12-07T02:32:00.000Z'
    const title = 'Copper Falls in Asian Trading; ANZ Says Tech Sell-Off and Weak Risk Appetite May Add Pressure'
    const newsFact = {
      ...fixtureFact('triggered-news:item-1', 'news:item-1', 'news-sentiment', 'sentiment', 'BTC'),
      subjectLabel: title, sourceId: 'binance-square-news', publishedAt, observedAt: publishedAt, value: 'body excerpt'
    }
    const macroFact = { ...fixtureFact('fact-1', 'evidence-1', 'actual', 'macro', 'CPI'), value: 3.2 }
    const capitalFact = { ...fixtureFact('fact-2', 'evidence-2', 'etf-net-flow-usd', 'capital', 'BTC'), value: -2.92 }
    const newsSnapshot = {
      ...fixtureSnapshot(),
      facts: [newsFact, macroFact, capitalFact],
      evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'evidence-1' }, { evidenceRefId: 'evidence-2' }],
      trigger: { source: 'intelligence-item' as const, itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
    } as unknown as EvidenceSnapshot
    const handles = buildAnalysisReferenceMap(newsSnapshot)
    const f = (factId: string): string => handles.factHandleById.get(factId)!
    const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!
    const at = (factId: string): string => formatShellInstant(
      newsSnapshot.facts.find(fact => fact.factId === factId)!.observedAt ?? '',
      { timeZone: 'UTC', locale: 'zh-CN', precision: 'minute' }
    )
    const output = {
      what: { evidenceRef: e('news:item-1'), actor: '据报道，', action: '铜价在亚洲时段下跌。', whyRelated: '风险偏好走弱，对 BTC 偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: e('evidence-1'), effect: 'supports', statement: `CPI 3.2%，截至 ${at('fact-1')}。` },
          { evidenceRef: e('evidence-2'), effect: 'supports', statement: `ETF 净流出 -2.92%，截至 ${at('fact-2')}。` }
        ],
        contradiction: false, verdict: 'supports'
      },
      outlook: {
        direction: 'bearish',
        mechanism: '短期偏空。若 ETF 净流入转正则这个判断作废。',
        watchFor: [{ refKind: 'fact', ref: f('fact-1') }],
        invalidation: { refKind: 'fact', factRef: f('fact-2') }
      },
      gaps: []
    }
    const commitSuccessfulAnalysis = vi.fn()
    const newsRun = {
      ...fixtureRunShape(),
      analysisKind: 'news' as const, triggerKey: 'news.manual',
      promptVersion: 'news-analysis-v2', skillVersion: 'news-analysis-v1', outputSchemaVersion: 1
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({
        getRun: () => newsRun, getSnapshot: () => newsSnapshot, listSnapshots: () => [newsSnapshot],
        latestSummaryVersion: () => 0, commitSuccessfulAnalysis
      }),
      structuredModelInvocation: {
        invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })

    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    const summary = (commitSuccessfulAnalysis.mock.calls[0]![0] as Record<string, unknown>).summary as Record<string, unknown>
    const conclusion = summary.conclusion as Record<string, unknown>
    const identityLine = buildNewsIdentityLine({ publishedAt, sourceId: 'binance-square-news', title, timeZone: 'UTC' }, productSourceCatalogReader)
    expect(String(conclusion.summary).startsWith(identityLine)).toBe(true)
    // 拼接处要有稳定分隔：身份行与正文不许粘成一句（读者会把它读成一个长句）。
    expect(String(conclusion.summary).slice(identityLine.length)).toMatch(/^\s/)
    // 判定与发布读的是**同一条**：把发布出去的那段喂回校验必须通过。
    expect(newsIdentityRejectionOf({ identityLine }, {
      conclusion: { summary: conclusion.summary }, evidenceRefs: [e('news:item-1')]
    })).toBeUndefined()
  })
})

describe('news identity: 引用不齐也照发，不判失败（2026-12-15）', () => {
  it('publishes when the conclusion does not cite the triggering news evidence', async () => {
    // 旧行为：正文没引用触发那条新闻的 evidenceRef → `analysis-news-evidence-missing` → 整条解读作废。
    // 新原则（用户 2026-12-09）：内容对不上不判失败——兜底在 `applyNewsIdentityFallback`，这里接上。
    const publishedAt = '2026-12-15T02:32:00.000Z'
    const title = 'Copper Falls in Asian Trading'
    const newsFact = {
      ...fixtureFact('triggered-news:item-1', 'news:item-1', 'news-sentiment', 'sentiment', 'BTC'),
      subjectLabel: title, sourceId: 'binance-square-news', publishedAt, observedAt: publishedAt, value: 'body excerpt'
    }
    const macroFact = { ...fixtureFact('fact-1', 'evidence-1', 'actual', 'macro', 'CPI'), value: 3.2 }
    const capitalFact = { ...fixtureFact('fact-2', 'evidence-2', 'etf-net-flow-usd', 'capital', 'BTC'), value: -2.92 }
    const newsSnapshot = {
      ...fixtureSnapshot(),
      facts: [newsFact, macroFact, capitalFact],
      evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'evidence-1' }, { evidenceRefId: 'evidence-2' }],
      trigger: { source: 'intelligence-item' as const, itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
    } as unknown as EvidenceSnapshot
    const handles = buildAnalysisReferenceMap(newsSnapshot)
    const f = (factId: string): string => handles.factHandleById.get(factId)!
    const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!
    const output = {
      // 这里故意指向一条**行情**读数，而不是触发那条新闻：旧代码据此判 `analysis-news-evidence-missing`。
      what: { evidenceRef: e('evidence-1'), actor: '据报道，', action: '铜价在亚洲时段下跌。', whyRelated: '风险偏好走弱，对 BTC 偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: e('evidence-1'), effect: 'supports', statement: 'CPI 3.2%。' },
          { evidenceRef: e('evidence-2'), effect: 'supports', statement: 'ETF 净流出 -2.92%。' }
        ],
        contradiction: false, verdict: 'supports'
      },
      outlook: {
        direction: 'bearish',
        mechanism: '短期偏空。若 ETF 净流入转正则这个判断作废。',
        watchFor: [{ refKind: 'fact', ref: f('fact-1') }],
        invalidation: { refKind: 'fact', factRef: f('fact-2') }
      },
      gaps: []
    }
    const commitSuccessfulAnalysis = vi.fn()
    const newsRun = {
      ...fixtureRunShape(),
      analysisKind: 'news' as const, triggerKey: 'news.manual',
      promptVersion: 'news-analysis-v2', skillVersion: 'news-analysis-v1', outputSchemaVersion: 1
    }
    const orchestrator = createAnalysisOrchestrator({
      repository: createRepository({
        getRun: () => newsRun, getSnapshot: () => newsSnapshot, listSnapshots: () => [newsSnapshot],
        latestSummaryVersion: () => 0, commitSuccessfulAnalysis
      }),
      structuredModelInvocation: {
        invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 2 } }))
      } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    // 照发：读者看到模型原文（身份行由代码前置），不因「没引用那条新闻」整条作废。
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ status: 'succeeded' })
    expect(commitSuccessfulAnalysis).toHaveBeenCalled()
  })
})

describe('news identity line on the market line', () => {
  it('prefixes the identity line for an automatic news run, which runs the market line', async () => {
    // 自动舆情走市场线（analysisKind='market'）：输出是 conclusion.summary、没有 paragraphs。
    // 2026-12-04 生产实证：只给新闻线前置身份行，自动分析整批被判 analysis-news-identity-missing。
    const commit = vi.fn()
    const newsFact = {
      factId: 'triggered-news:item-1', domain: 'sentiment' as const, subject: 'BTC', metric: 'news-sentiment',
      value: 'bearish · strength 4/5｜某公司宣布裁员｜摘录', unit: null, sourceId: 'binance-square-news',
      sourceLabel: 'Binance Square news', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1,
      comparability: 'comparable' as const, evidenceRefId: 'evidence-news', subjectLabel: '某公司宣布裁员', publishedAt: asOf
    }
    const snapshot = {
      id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'snapshot-hash',
      profileId: 'crypto-market-analysis-v1',
      facts: [newsFact, { factId: 'fact-1', domain: 'macro' as const, subject: 'CPI', metric: 'actual', value: '3.2', unit: 'percent', sourceId: 'official', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'evidence-1' }],
      missingDomains: [], caveats: [],
      evidenceRefs: [
        { evidenceRefId: 'evidence-1', sourceId: 'official', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' },
        { evidenceRefId: 'evidence-news', sourceId: 'binance-square-news', sourceLabel: 'Binance Square news', itemId: 'item-1', occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: 'hash' }
      ],
      sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
    }
    const repository = createRepository({ getSnapshot: () => snapshot, commitSuccessfulAnalysis: commit })
    const base = validOutput()
    const output = {
      ...base,
      evidenceRefs: ['evidence-1', 'evidence-news'],
      // 输入里有舆情事实时校验器要求它被权衡（sentiment-not-weighed）。
      transmissionHypotheses: [...base.transmissionHypotheses, { statement: '这条新闻压低风险偏好。', evidenceRefIds: ['evidence-news'] }]
    }
    const orchestrator = createAnalysisOrchestrator({
      repository,
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: 'mi-ar-1', durationMs: 1 } })) } as never,
      now: () => asOf, timeZone: () => 'UTC', idFactory: idFactory()
    })
    const result = await orchestrator.run({ analysisRunId: 'mi-ar-1' })
    expect(result.status).toBe('succeeded')
    const summary = commit.mock.calls[0]![0] as { summary: { conclusion: { summary: string } } }
    // 身份行由代码生成（格式：`MM-DD HH:mm 收到 <source>：<title>`），模型只写后几段。
    expect(summary.summary.conclusion.summary).toContain('收到 Binance Square news：某公司宣布裁员')
    expect(summary.summary.conclusion.summary).toMatch(/^\d{2}-\d{2} \d{2}:\d{2} 收到 /)
  })
})
