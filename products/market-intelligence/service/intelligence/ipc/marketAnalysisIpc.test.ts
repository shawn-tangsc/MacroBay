import { describe, expect, it, vi } from 'vitest'

import { MARKET_ANALYSIS_IPC_METHODS } from '../../../contracts/marketAnalysisIpcContracts'
import { registerMarketAnalysisIpc } from './marketAnalysisIpc'

const timelineEntry = {
  id: 'mi-tl-1', schemaVersion: 1 as const, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1',
  kind: 'analysis' as const, status: 'published' as const, occurredAt: '2026-09-28T00:00:00.000Z',
  summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
}

function harness() {
  const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
  const repository = {
    listTimeline: vi.fn((input: { eventGroupId?: string; cursor?: string | null; limit?: number }) => ({
      items: input.cursor === 'opaque-next' ? [] : [timelineEntry], nextCursor: input.cursor ? null : 'opaque-next'
    })),
    getTimelineEntry: vi.fn(() => timelineEntry),
    listFailedRuns: vi.fn(() => ({
      items: [{
        id: 'mi-ar-failed', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1',
        snapshotHash: 'snapshot-hash', analysisPhase: 'initial', triggerKey: 'manual.refresh', idempotencyKey: 'key',
        status: 'failed', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'policy',
        promptVersion: 'market-analysis-v2', skillVersion: 'market-analysis-v1', outputSchemaVersion: 3,
        jobRunId: null, traceId: null, failureCode: 'analysis-timeout', failureDetailCode: 'timeout', validationMode: null,
        queuedAt: '2026-09-28T00:00:00.000Z', startedAt: '2026-09-28T00:00:01.000Z', completedAt: '2026-09-28T00:01:00.000Z'
      }],
      nextCursor: null
    })),
    records: {
      latestAttempt: vi.fn(() => ({ id: 'mi-ar-failed', eventGroupId: 'mi-eg-1', status: 'invalid-output', failureCode: 'analysis-invalid-output-schema', queuedAt: '2026-09-28T00:00:00.000Z', snapshotId: 'mi-es-1', privateBody: 'never-display' })),
      listRuns: vi.fn(() => [{ id: 'mi-ar-failed', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'invalid-output', failureCode: 'analysis-invalid-output-schema', queuedAt: '2026-09-28T00:00:00.000Z', snapshotId: 'mi-es-1', startedAt: null, privateBody: 'never-display' }])
    },
    getEventGroup: vi.fn((id: string) => id === 'mi-eg-1' ? { id, currentSummaryId: 'mi-as-1', eventRefs: ['item-1'] }
      : id === 'mi-eg-signal' ? { id, currentSummaryId: null, eventRefs: [] } : undefined),
    getRun: vi.fn(() => ({
      id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial' as const, status: 'succeeded' as const,
      failureCode: null, queuedAt: '2026-09-28T00:00:00.000Z', startedAt: '2026-09-28T00:00:01.000Z', completedAt: '2026-09-28T00:00:02.000Z'
    })),
    getSnapshot: vi.fn(() => ({ asOf: '2026-09-28T00:00:00.000Z', dataCutoff: '2026-09-28T00:00:00.000Z', evidenceRefs: ['evidence-1'] })),
    getSummaryForRun: vi.fn(() => ({ id: 'mi-as-1', analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1' })),
    getSummary: vi.fn(() => ({
      id: 'mi-as-1', schemaVersion: 1 as const, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
      eventAssessment: '市场情绪偏谨慎', knownFacts: [], transmissionHypotheses: [], marketReaction: [],
      supportingEvidence: [], counterEvidence: [], scenarios: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [], createdAt: '2026-09-28T00:00:02.000Z'
    })),
    listPredictions: vi.fn(() => [{
      id: 'mi-pr-1', summaryId: 'mi-as-1', asset: 'BTC' as const, horizonStart: '2026-09-28T00:00:00.000Z',
      horizonEnd: '2026-09-28T01:00:00.000Z', baseCase: '震荡', conditions: [], invalidation: '跌破',
      nextCatalyst: null, status: 'pending' as const, verificationDueAt: '2026-09-28T01:00:00.000Z', createdAt: '2026-09-28T00:00:02.000Z'
    }])
  }
  const sessions = { requestInitialAnalysis: vi.fn(async () => ({ itemId: 'item-1', queued: true as const })) }
  registerMarketAnalysisIpc((productId, method, handler) => {
    expect(productId).toBe('market-intelligence')
    handlers.set(method, handler)
  }, repository as never, {}, sessions)
  return { handlers, repository, sessions }
}

describe('read-only news interpretation endpoint (R37)', () => {
  const harnessWithReader = (readNewsInterpretation: (itemId: string) => Promise<unknown>) => {
    const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
    registerMarketAnalysisIpc((_productId, method, handler) => handlers.set(method, handler), {
      getEventGroup: () => undefined, records: { latestAttempt: () => undefined }, getSnapshot: () => undefined, getSummary: () => undefined,
      listTimeline: () => ({ items: [] }), getTimelineEntry: () => undefined, getRun: () => undefined,
      getSummaryForRun: () => undefined, listPredictions: () => []
    } as never, {}, { readNewsInterpretation: readNewsInterpretation as never })
    return handlers
  }

  it('delegates the item id and returns whatever the reader says', async () => {
    const read = vi.fn(async (itemId: string) => ({ itemId, state: 'available' as const, currentEvidenceFingerprint: 'fp-current' }))
    const handlers = harnessWithReader(read)
    await expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.readNewsInterpretation)?.({ itemId: 'item-1' }))
      .resolves.toMatchObject({ state: 'available', currentEvidenceFingerprint: 'fp-current' })
    expect(read).toHaveBeenCalledWith('item-1')
  })

  it('validates the write payload with its own reader and delegates the item id', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
    const request = vi.fn(async (itemId: string) => ({ state: 'queued' as const, itemId }))
    registerMarketAnalysisIpc((_productId, method, handler) => handlers.set(method, handler), {
      getEventGroup: () => undefined, records: { latestAttempt: () => undefined }, getSnapshot: () => undefined, getSummary: () => undefined,
      listTimeline: () => ({ items: [] }), getTimelineEntry: () => undefined, getRun: () => undefined,
      getSummaryForRun: () => undefined, listPredictions: () => []
    } as never, {}, { requestNewsInterpretation: request as never })
    const handler = handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestNewsInterpretation)!
    await expect(handler({ itemId: 'item-1' })).resolves.toEqual({ state: 'queued', itemId: 'item-1' })
    expect(request).toHaveBeenCalledWith('item-1')
    await expect(handler({ itemId: 'item-1', window: '1h' })).rejects.toThrow('market-analysis-invalid-input')
    await expect(handler({})).rejects.toThrow('market-analysis-invalid-input')
  })

  it('refuses its own payload shape instead of reusing another command’s reader', async () => {
    const handlers = harnessWithReader(async (itemId: string) => ({ itemId, state: 'none' as const, currentEvidenceFingerprint: null }))
    const handler = handlers.get(MARKET_ANALYSIS_IPC_METHODS.readNewsInterpretation)!
    await expect(handler({})).rejects.toThrow('market-analysis-invalid-input')
    await expect(handler({ itemId: 'item-1', extra: true })).rejects.toThrow('market-analysis-invalid-input')
    await expect(handler({ itemId: '' })).rejects.toThrow('market-analysis-invalid-input')
    await expect(handler('item-1')).rejects.toThrow('market-analysis-invalid-input')
  })
})

describe('marketAnalysisIpc', () => {
  it('returns the latest persisted attempt without private provider or snapshot content', () => {
    const { handlers } = harness()
    expect(handlers.get('marketAnalysis.getLatestAttempt')?.({})).toEqual({
      id: 'mi-ar-failed', status: 'invalid-output', failureCode: 'analysis-invalid-output-schema', queuedAt: '2026-09-28T00:00:00.000Z', evidenceCount: 1
    })
  })
  it('re-runs the same event group through the existing entry when a conclusion is regenerated', async () => {
    const { handlers, sessions } = harness()
    // 「重新生成」不是新 IPC、也不覆盖旧记录：走同一个入口，只是把目标换成读者正在看的那一组。
    await expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)?.({ eventGroupId: 'mi-eg-1' }))
      .resolves.toEqual({ itemId: 'item-1', queued: true })
    expect(sessions.requestInitialAnalysis).toHaveBeenCalledWith('item-1', undefined, 'refresh', 'manual')
    // 组不存在：具名拒绝，不去猜一个 item。
    await expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)?.({ eventGroupId: 'mi-eg-missing' }))
      .rejects.toThrow('analysis-event-group-not-found')
    // 和别的目标混着传：整条请求非法。
    await expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)?.({ eventGroupId: 'mi-eg-1', mode: 'refresh' }))
      .rejects.toThrow('analysis-invalid-request')
  })

  it('按组重跑：组里没有条目（模块信号、定时盘口建的组）走按组入口，不在门口被拒', async () => {
    // 2026-11-29 的真缺陷：`eventRefs` 为空 → 入口取不到 itemId → 抛 `analysis-not-eligible`，
    // 而模块信号与定时盘口建的组天生就是这一类，于是那颗按钮点了必然失败。
    const { handlers, sessions, repository } = harness()
    const groupCorrection = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    registerMarketAnalysisIpc((_productId, method, handler) => { handlers.set(method, handler) },
      repository as never, {}, { ...sessions, requestGroupCorrection: groupCorrection })
    await expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)?.({ eventGroupId: 'mi-eg-signal' }))
      .resolves.toEqual({ eventGroupId: 'mi-eg-signal', queued: true })
    expect(groupCorrection).toHaveBeenCalledWith('mi-eg-signal')
    // 有条目时仍走原路：按组入口不是替代品，只是这一类组的出口。
    expect(sessions.requestInitialAnalysis).not.toHaveBeenCalled()
    // 装配漏了这条入口：拒绝要具名，不能让读者点了没反应。
    const bare = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
    registerMarketAnalysisIpc((_productId, method, handler) => { bare.set(method, handler) }, repository as never, {}, sessions)
    await expect(bare.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)?.({ eventGroupId: 'mi-eg-signal' }))
      .rejects.toThrow('analysis-initial-request-unavailable')
  })

  /**
   * 宏观页「叫辰龙解读」（Chief 2026-12-07）：`manual.refresh` + 模块 `ust-rates` 走同一个入口；
   * 模块 id 只收白名单，别的值按非法请求拒——猜一个模块会把署名落到别人身上。
   */
  it('passes the allowed module id through, and refuses any other value', async () => {
    const { handlers, sessions, repository } = harness()
    const groupCorrection = vi.fn(async (eventGroupId: string, triggerKey?: string, moduleId?: string) => ({ eventGroupId, queued: true as const, triggerKey, moduleId }))
    registerMarketAnalysisIpc((_productId, method, handler) => { handlers.set(method, handler) },
      repository as never, {}, { ...sessions, requestGroupCorrection: groupCorrection })
    const call = handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)!
    await expect(call({ eventGroupId: 'mi-eg-signal', moduleId: 'ust-rates' })).resolves.toMatchObject({ queued: true })
    expect(groupCorrection).toHaveBeenCalledWith('mi-eg-signal', undefined, 'ust-rates')
    // 白名单之外的模块 id：拒绝，不猜、不回落成「无模块」（那会把署名落到酉鸡）。
    await expect(call({ eventGroupId: 'mi-eg-signal', moduleId: 'macro-calendar' })).rejects.toThrow('analysis-invalid-request')
    await expect(call({ eventGroupId: 'mi-eg-signal', moduleId: 7 })).rejects.toThrow('analysis-invalid-request')
  })

  /**
   * 2026-12-07 09:5x：「立即分析」的链路下拉。选了就把模块 id 交给运行排期；不选时**调用形状**
   * 与加下拉之前逐字相同（四个参数，没有第五个）——默认项不是新行为。
   */
  it('forwards the picked chain to the run, and keeps the default call shape', async () => {
    const { handlers, sessions, repository } = harness()
    const call = handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)!
    await expect(call({ mode: 'refresh', moduleId: 'fear-greed' })).resolves.toMatchObject({ queued: true })
    expect(sessions.requestInitialAnalysis).toHaveBeenLastCalledWith(undefined, undefined, 'refresh', 'manual', { moduleId: 'fear-greed' })
    await expect(call({ mode: 'refresh' })).resolves.toMatchObject({ queued: true })
    expect(sessions.requestInitialAnalysis).toHaveBeenLastCalledWith(undefined, undefined, 'refresh', 'manual')
    // 不能空跑的两档（辰龙要绑一场发布、申猴按新闻条目触发）不在白名单里：拒绝，不猜。
    await expect(call({ mode: 'refresh', moduleId: 'macro-calendar' })).rejects.toThrow('analysis-invalid-request')
    await expect(call({ mode: 'refresh', moduleId: 'news-sentiment' })).rejects.toThrow('analysis-invalid-request')
  })

  /**
   * 子鼠 · 市场状态（每周）（用户 2026-12-13）：下拉里新增那一项走**周档**那一跳。
   *
   * 三条判据：① 不与盘中那条路混（`requestInitialAnalysis` 一次都不许被调，否则就冒充日档）；
   * ② 本周已有运行时给具名拒绝 `analysis-weekly-already-ran`，界面据此说「本周已经跑过」；
   * ③ 带着条目或重跑指针来是形状不对，拒绝而不是猜。
   */
  it('runs the weekly regime from the manual dropdown instead of falling back to the intraday chain', async () => {
    const { handlers, sessions, repository } = harness()
    const weekly = vi.fn(async (): Promise<{ state: 'queued'; eventGroupId: string } | { state: 'not-due' }> => ({ state: 'queued' as const, eventGroupId: 'mi-eg-weekly-1' }))
    registerMarketAnalysisIpc((_productId, method, handler) => { handlers.set(method, handler) },
      repository as never, {}, { ...sessions, requestWeeklyRegime: weekly })
    const call = handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)!

    await expect(call({ mode: 'refresh', moduleId: 'market-state-weekly' })).resolves.toEqual({ eventGroupId: 'mi-eg-weekly-1', queued: true })
    expect(weekly).toHaveBeenCalledTimes(1)
    // ① 选了每周就不许再落到盘中：那条入口一次都不该被调到。
    expect(sessions.requestInitialAnalysis).not.toHaveBeenCalled()

    // ② 本周已跑过：不是失败，也不再排第二次。
    weekly.mockResolvedValueOnce({ state: 'not-due' as const })
    await expect(call({ mode: 'refresh', moduleId: 'market-state-weekly' })).rejects.toThrow('analysis-weekly-already-ran')

    // ③ 带着条目/重跑指针来：形状不对，拒绝。
    await expect(call({ eventGroupId: 'mi-eg-1', moduleId: 'market-state-weekly' })).rejects.toThrow('analysis-invalid-request')
    await expect(call({ retryRunId: 'mi-ar-1', mode: 'refresh', moduleId: 'market-state-weekly' })).rejects.toThrow('analysis-invalid-request')

    // 装配漏了这条入口：具名拒绝，不让读者点了没反应。
    const bare = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
    registerMarketAnalysisIpc((_productId, method, handler) => { bare.set(method, handler) }, repository as never, {}, sessions)
    await expect(bare.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)?.({ mode: 'refresh', moduleId: 'market-state-weekly' }))
      .rejects.toThrow('analysis-initial-request-unavailable')
  })

  it('supports timeline pagination through the product IPC boundary', async () => {
    const { handlers, repository } = harness()
    // 时间轴现在会在这一层 await 日报读口再合并，所以调用方是异步的。
    const firstPage = await handlers.get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)?.({ eventGroupId: 'mi-eg-1', limit: 1 }) as { schemaVersion: number; items: readonly Record<string, unknown>[]; nextCursor: string | null }
    expect(firstPage).toMatchObject({ schemaVersion: 1, nextCursor: 'opaque-next' })
    // 已发布行 + 一次失败运行补出来的行（那次运行没有时间轴行，读者回看时要能看到它失败了）。
    expect(firstPage.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'mi-tl-1', status: 'published', runKey: 'mi-ar-1', failureCode: null }),
      expect.objectContaining({
        id: 'run:mi-ar-failed', status: 'failed', analysisRunId: 'mi-ar-failed',
        runKey: 'mi-ar-failed', failureCode: 'analysis-invalid-output-schema', safeTitle: ''
      })
    ]))
    // 运行行上的其它字段不进渲染层。
    expect(JSON.stringify(firstPage.items)).not.toContain('privateBody')
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)?.({ eventGroupId: 'mi-eg-1', cursor: 'opaque-next', limit: 1 })).toMatchObject({ items: [], nextCursor: null })
    expect(repository.listTimeline).toHaveBeenNthCalledWith(2, { eventGroupId: 'mi-eg-1', cursor: 'opaque-next', limit: 1 })
  })

  it('rejects malformed cursor and invalid event-group payloads before repository access', async () => {
    const { handlers, repository } = harness()
    expect(() => handlers.get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)?.({ cursor: 7 })).toThrow('analysis-invalid-cursor')
    expect(() => handlers.get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)?.({ eventGroupId: '' })).toThrow('analysis-invalid-request')
    expect(() => handlers.get(MARKET_ANALYSIS_IPC_METHODS.getWorkspaceBinding)?.({ eventGroupId: 'missing' })).toThrow('analysis-not-available')
    expect(repository.listTimeline).not.toHaveBeenCalled()
  })

  it('serves the failed-run page through its own read endpoint and validates its input', () => {
    const { handlers, repository } = harness()
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.listFailedRuns)?.({ limit: 50 })).toEqual({
      schemaVersion: 1,
      items: [expect.objectContaining({
        id: 'run:mi-ar-failed', analysisRunId: 'mi-ar-failed', status: 'failed', safeTitle: '',
        summaryRef: null, runKey: 'mi-ar-failed', failureCode: 'analysis-timeout'
      })],
      nextCursor: null
    })
    expect(repository.listFailedRuns).toHaveBeenCalledWith({ limit: 50 })
    // 边界错误与时间轴同一套：不认识的游标是 cursor 错误，页大小越界是 request 错误。
    const handler = handlers.get(MARKET_ANALYSIS_IPC_METHODS.listFailedRuns)!
    expect(() => handler({ limit: 0 })).toThrow('analysis-invalid-request')
    expect(() => handler({ limit: 51 })).toThrow('analysis-invalid-request')
    expect(() => handler({ cursor: 7 })).toThrow('analysis-invalid-cursor')
  })

  it('returns safe timeline, run, summary, prediction and workspace DTOs', async () => {
    const { handlers } = harness()
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.getTimelineEntry)?.({ id: 'mi-tl-1' })).toEqual(expect.objectContaining({ id: 'mi-tl-1' }))
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.getAnalysisRun)?.({ id: 'mi-ar-1' })).toEqual(expect.objectContaining({ id: 'mi-ar-1', status: 'succeeded', evidenceCount: 1 }))
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.getSummary)?.({ id: 'mi-as-1' })).toEqual(expect.objectContaining({ id: 'mi-as-1', version: 1 }))
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.listPredictions)?.({ summaryId: 'mi-as-1' })).toEqual([expect.objectContaining({ id: 'mi-pr-1', status: 'pending' })])
    expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.getWorkspaceBinding)?.({ eventGroupId: 'mi-eg-1' })).toEqual({ agentId: 'crypto-market-analyst', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', summaryId: 'mi-as-1' })
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_ACCEPTANCE', package: 'MI-A06', event: 'timeline-ipc', status: 'pass', details: { pageItems: 1, nextCursor: false, summaryVersion: 1, predictionStatus: 'pending', followUpSessionCreated: false } }))
  })

  it('validates the follow-up binding before reporting that the Agent is not yet enabled', async () => {
    const { handlers } = harness()
    await expect(handlers.get(MARKET_ANALYSIS_IPC_METHODS.startFollowUp)?.({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1' })).rejects.toThrow('analysis-follow-up-unavailable')
    expect(() => handlers.get(MARKET_ANALYSIS_IPC_METHODS.startFollowUp)?.({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', extra: true })).toThrow('analysis-invalid-request')
  })
})

describe('顶层「立即分析」在没有合格情报时退回按组重跑', () => {
  const harnessWith = (sessions: Record<string, unknown>) => {
    const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
    const repository = {
      listTimeline: () => ({ items: [{ id: 'mi-tl-1', eventGroupId: 'mi-eg-newest' }], nextCursor: null }),
      getEventGroup: () => undefined, getTimelineEntry: () => undefined, getRun: () => undefined,
      getSummaryForRun: () => undefined, getSummary: () => undefined, listPredictions: () => [],
      listFailedRuns: () => ({ items: [], nextCursor: null }), records: { latestAttempt: () => undefined },
      getSnapshot: () => undefined
    }
    registerMarketAnalysisIpc((_p, method, handler) => { handlers.set(method, handler) }, repository as never, {}, sessions as never)
    return handlers.get(MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis)!
  }

  it('周末没有新情报：不报错，按最近一次已发布结论那一组重跑', async () => {
    // 2026-11-29 用户点「立即分析」看到「重新分析请求未成功」的真因：条目入口在周末必然挑不到合格条目。
    const groupCorrection = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    const handler = harnessWith({
      requestInitialAnalysis: async () => { throw new Error('analysis-not-eligible') },
      requestGroupCorrection: groupCorrection
    })
    await expect(handler({ mode: 'refresh' })).resolves.toEqual({ eventGroupId: 'mi-eg-newest', queued: true })
    expect(groupCorrection).toHaveBeenCalledWith('mi-eg-newest')
  })

  it('别的拒绝原因照旧往上抛，不许被这条兜底吃掉', async () => {
    const handler = harnessWith({
      requestInitialAnalysis: async () => { throw new Error('analysis-provider-not-ready') },
      requestGroupCorrection: vi.fn()
    })
    await expect(handler({ mode: 'refresh' })).rejects.toThrow('analysis-provider-not-ready')
  })
})
