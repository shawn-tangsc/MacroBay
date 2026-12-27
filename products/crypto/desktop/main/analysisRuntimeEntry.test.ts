import { afterEach, describe, expect, it, vi } from 'vitest'
import './analysisRuntimeEntry'

/**
 * 回归守卫（2026-12-22 推送事故）：`analysisRuntimeEntry` 建出 AR 运行时后必须挂上新闻线的
 * 晚绑定（判定落库即排、升级即排、卡片自动分析读口、舆情信号 producer）与诊断日志口。
 *
 * 曾因产品 service 层被删（191065d4d）整段晚绑定静默消失：新新闻只进内存 pending、不建组不入队，
 * 线上表现为手机收不到新闻推送。这里断言装配调用点真的把 AR 运行时交了出去。
 */
const mocks = vi.hoisted(() => ({
  bind: vi.fn(),
  setDiagnostic: vi.fn(),
  registerRuntime: vi.fn(),
  submitInternalCandidate: vi.fn(),
  analysisRoleForTrigger: vi.fn(),
  configureCalendarInternalCandidateWriter: vi.fn(),
  calendarWriter: undefined as undefined | ((candidate: Record<string, unknown>) => unknown),
  agentRoles: [
    { agentId: 'zodiac-dragon', title: '辰龙 · 宏观研究所' },
    { agentId: 'zodiac-dog', title: '戌狗 · 合约赌坊' },
    { agentId: 'zodiac-rooster', title: '酉鸡 · 跨资产策略师' },
    { agentId: 'zodiac-ox', title: '丑牛 · 事件监听台' }
  ],
  captured: { factory: undefined as undefined | ((ports: Record<string, unknown>) => unknown) },
  dispatch: { queryNewsSentiment: async () => ({ state: 'unavailable' }) }
}))

vi.mock('@platform/desktop/main/analysisRuntimeAssembly', () => ({
  registerPlatformAnalysisRuntimeFactory: (factory: (ports: Record<string, unknown>) => unknown) => {
    mocks.captured.factory = factory
  }
}))

vi.mock('@capabilities/intelligence', () => ({
  bindNewsSentimentAnalysisRuntime: mocks.bind,
  configuredIntelligenceRuntime: () => ({
    reads: {
      listItems: () => [],
      listRevisions: () => [],
      latestNewsSentiment: () => undefined,
      newsJudgementOf: undefined,
      queryNewsSentiment: undefined,
      readItem: undefined
    }
  }),
  configuredIntelligenceNewsAccess: () => ({
    newsPushMagnitudeOf: () => undefined,
    magnitudeOf: () => undefined,
    latestNewsSentimentByStoryKey: () => undefined,
    escalationByItemId: () => undefined,
    newsBodyOf: () => undefined,
    onSignalsQueued: () => undefined
  }),
  createNewsAnalysisBaselineStore: vi.fn(() => ({ read: () => undefined, init: () => '2026-12-21T00:00:00.000Z', close: () => undefined })),
  newsAnalysisBaselinePolicy: { fileName: 'intelligence-news-analysis-baseline.sqlite' }
}))

vi.mock('@capabilities/briefing', () => ({
  registerMarketAnalysisRuntime: mocks.registerRuntime,
  analysisRoleForTrigger: mocks.analysisRoleForTrigger,
  agentRoles: mocks.agentRoles
}))

vi.mock('@capabilities/we-media', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capabilities/we-media')>()
  return { ...actual, submitInternalCandidate: mocks.submitInternalCandidate }
})

vi.mock('@capabilities/event-watch', () => ({
  installLegacyCalendarPorts: vi.fn(),
  configureCalendarInternalCandidateWriter: (writer: (candidate: Record<string, unknown>) => unknown) => {
    mocks.calendarWriter = writer
    mocks.configureCalendarInternalCandidateWriter(writer)
  }
}))

vi.mock('@platform/ai/analysis-run/query/capabilityQueryDispatch', () => ({
  currentCapabilityQueryDispatch: () => mocks.dispatch
}))

vi.mock('@platform/ai/analysis-run/run/diagnosticLog', () => ({
  setAnalysisDiagnosticLog: mocks.setDiagnostic
}))

vi.mock('@platform/ai/analysis-run/run/modelNetworkReadiness', () => ({
  createModelNetworkReadinessGate: () => ({ wait: async () => 'ready' })
}))

vi.mock('@platform/settings/store/marketAnalysisSettingsService', () => ({
  createMarketAnalysisSettingsService: () => ({ getSettings: vi.fn(), updateSettings: vi.fn() })
}))

vi.mock('@platform/settings/store/marketAnalysisSettingsStore', () => ({
  createMarketAnalysisSettingsJsonStorage: () => ({}),
  createMarketAnalysisSettingsStore: () => ({})
}))

vi.mock('./analysisRunIpc', () => ({
  registerMarketAnalysisIpc: vi.fn(),
  analysisManualEntryWiring: () => ({})
}))

vi.mock('../../catalogs/analysisModelVocabulary', () => ({ analysisModelVocabulary: {} }))
vi.mock('../../catalogs/analysisRunRequestIdentity', () => ({ marketAnalysisInitialRequestIdentity: {} }))
vi.mock('../../catalogs/analysisSignalPolicy', () => ({ marketAnalysisSignalWiring: {} }))

afterEach(() => {
  mocks.bind.mockClear()
  mocks.setDiagnostic.mockClear()
  mocks.registerRuntime.mockClear()
  mocks.submitInternalCandidate.mockReset()
  mocks.analysisRoleForTrigger.mockReset()
  mocks.configureCalendarInternalCandidateWriter.mockReset()
})

describe('analysisRuntimeEntry late bindings', () => {
  it('建出 AR 运行时后把 repository/requestSignalAnalysis/baseline/log 交给新闻晚绑定入口', async () => {
    const factory = mocks.captured.factory
    expect(factory).toBeTypeOf('function')

    const repository = { getRun: () => undefined, listLatestSignalLedgerStates: () => [] }
    const requestSignalAnalysis = vi.fn(async () => ({ state: 'queued' }))
    const runtime = {
      repository,
      requestSignalAnalysis,
      requestInitialAnalysis: vi.fn(),
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
      sendConclusion: vi.fn(),
      dispose: vi.fn()
    }
    mocks.registerRuntime.mockReturnValue(runtime)
    const log = vi.fn()

    const handle = factory!({
      dataDir: '/tmp/intel-analysis-entry-test',
      jobRuntime: {},
      now: () => '2026-12-21T00:00:00.000Z',
      getTimeZone: () => 'Asia/Shanghai',
      getAppLanguage: async () => 'zh-CN',
      structuredModelInvocation: {},
      notifications: { submit: vi.fn() },
      getProviderState: async () => ({}),
      platformFetch: vi.fn(),
      log,
      readPorts: { get: () => undefined }
    }) as { runtime?: unknown }

    expect(handle?.runtime).toBe(runtime)
    expect(mocks.bind).toHaveBeenCalledTimes(1)
    expect(mocks.bind).toHaveBeenCalledWith({
      repository,
      requestAnalysis: requestSignalAnalysis,
      baseline: expect.objectContaining({ read: expect.any(Function), init: expect.any(Function) }),
      log
    })
    expect(mocks.setDiagnostic).toHaveBeenCalledWith(log)
  })

  it('§9.45 把 recordAnalysisPostCard 接到 submitInternalCandidate：角色表署名/providerId、sourceRef、时间；写失败只日志', async () => {
    const factory = mocks.captured.factory
    expect(factory).toBeTypeOf('function')
    const runtime = {
      repository: { getRun: () => undefined, listLatestSignalLedgerStates: () => [] },
      requestSignalAnalysis: vi.fn(async () => ({ state: 'queued' })),
      requestInitialAnalysis: vi.fn(), getSettings: vi.fn(), updateSettings: vi.fn(), sendConclusion: vi.fn(), dispose: vi.fn()
    }
    mocks.registerRuntime.mockReturnValue(runtime)
    const log = vi.fn()
    factory!({
      dataDir: '/tmp/intel-analysis-entry-test', jobRuntime: {}, now: () => '2026-12-26T00:00:00.000Z',
      getTimeZone: () => 'Asia/Shanghai', getAppLanguage: async () => 'zh-CN', structuredModelInvocation: {},
      notifications: { submit: vi.fn() }, getProviderState: async () => ({}), platformFetch: vi.fn(), log, readPorts: { get: () => undefined }
    })
    const options = mocks.registerRuntime.mock.calls.at(-1)![0] as { recordAnalysisPostCard?: (input: { run: Record<string, unknown>; summary: Record<string, unknown> }) => void }
    expect(options.recordAnalysisPostCard).toBeTypeOf('function')
    const cases = [
      ['zodiac-dragon', '辰龙 · 宏观研究所', 'signal.ust-rates.test'],
      ['zodiac-dog', '戌狗 · 合约赌坊', 'signal.open-interest.test'],
      ['zodiac-rooster', '酉鸡 · 跨资产策略师', 'schedule.asia.open']
    ] as const
    for (const [agentId, title, triggerKey] of cases) {
      mocks.analysisRoleForTrigger.mockReturnValue({ agentId })
      mocks.submitInternalCandidate.mockReturnValue({ ok: true, id: `cand-${agentId}` })
      options.recordAnalysisPostCard!({
        run: { id: `mi-ar-${agentId}`, triggerKey, moduleId: null },
        summary: { postCard: { text: `观点卡-${agentId}` }, createdAt: '2026-12-26T08:00:00.000Z' }
      })
      expect(mocks.submitInternalCandidate).toHaveBeenLastCalledWith({
        pool: 'view', text: `观点卡-${agentId}`, sourceRef: `analysis-run:mi-ar-${agentId}`,
        sourceLabel: title, providerId: agentId, providerLabel: title,
        sourcePublishedAt: Date.parse('2026-12-26T08:00:00.000Z'), eventAt: Date.parse('2026-12-26T08:00:00.000Z')
      })
    }
    // 没有 postCard 不写。
    mocks.submitInternalCandidate.mockClear()
    mocks.analysisRoleForTrigger.mockReturnValue({ agentId: 'zodiac-dragon' })
    options.recordAnalysisPostCard!({ run: { id: 'mi-ar-empty', triggerKey: 'signal.ust-rates.test', moduleId: null }, summary: { postCard: { text: '  ' }, createdAt: '2026-12-26T08:00:00.000Z' } })
    expect(mocks.submitInternalCandidate).not.toHaveBeenCalled()
    // 写失败只记录日志，不抛。
    mocks.submitInternalCandidate.mockReturnValue({ ok: false, reason: 'candidates-not-wired' })
    expect(() => options.recordAnalysisPostCard!({
      run: { id: 'mi-ar-fail', triggerKey: 'signal.ust-rates.test', moduleId: null },
      summary: { postCard: { text: '卡' }, createdAt: '2026-12-26T08:00:00.000Z' }
    })).not.toThrow()
    expect(log).toHaveBeenCalledWith('warn', 'analysis-post-card-write-failed', expect.objectContaining({ runId: 'mi-ar-fail', reason: 'candidates-not-wired' }))
    // 角色解析不到不写、只日志。
    mocks.submitInternalCandidate.mockClear()
    mocks.analysisRoleForTrigger.mockReturnValue(undefined)
    options.recordAnalysisPostCard!({ run: { id: 'mi-ar-role-missing', triggerKey: 'unknown', moduleId: null }, summary: { postCard: { text: '卡' }, createdAt: '2026-12-26T08:00:00.000Z' } })
    expect(mocks.submitInternalCandidate).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('warn', 'analysis-post-card-skipped', expect.objectContaining({ runId: 'mi-ar-role-missing', reason: 'role-not-found' }))
  })

  it('§9.45 丑牛候选写口生产装配：configureCalendarInternalCandidateWriter 已注入并映射到 submitInternalCandidate（署名取角色表）', () => {
    const factory = mocks.captured.factory
    expect(factory).toBeTypeOf('function')
    mocks.registerRuntime.mockReturnValue({ repository: {}, requestSignalAnalysis: vi.fn(), requestInitialAnalysis: vi.fn(), getSettings: vi.fn(), updateSettings: vi.fn(), sendConclusion: vi.fn(), dispose: vi.fn() })
    factory!({
      dataDir: '/tmp/intel-analysis-entry-test', jobRuntime: {}, now: () => '2026-12-26T00:00:00.000Z',
      getTimeZone: () => 'Asia/Shanghai', getAppLanguage: async () => 'zh-CN', structuredModelInvocation: {},
      notifications: { submit: vi.fn() }, getProviderState: async () => ({}), platformFetch: vi.fn(), log: vi.fn(), readPorts: { get: () => undefined }
    })
    expect(mocks.configureCalendarInternalCandidateWriter).toHaveBeenCalledTimes(1)
    const writer = mocks.calendarWriter
    expect(writer).toBeTypeOf('function')
    mocks.submitInternalCandidate.mockReturnValue({ ok: true, idempotent: false, candidate: { id: 'cand-ox-1', status: 'pending_gate' } })
    const interpretation = writer!({
      pool: 'view', contentKind: 'text', text: '丑牛解读观点卡', sourceKind: 'analysis',
      sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN', sourceLabel: '丑牛 · 日历播报',
      sourcePublishedAt: 1000, providerKind: 'agent', providerId: 'zodiac-ox', providerLabel: '丑牛 · 日历播报',
      eventAt: 900, idempotencyKey: 'calendar-interpretation:evt-1:cpi:zh-CN'
    })
    expect(interpretation).toEqual({ ok: true, candidate: { id: 'cand-ox-1', status: 'pending_gate' }, idempotent: false })
    expect(mocks.submitInternalCandidate).toHaveBeenLastCalledWith({
      pool: 'view', text: '丑牛解读观点卡', sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN',
      sourceLabel: '丑牛 · 事件监听台', providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台',
      sourcePublishedAt: 1000, eventAt: 900
    })
    // 播报素材：pool=material + title 原样透传；署名仍取角色表（不采用输入里的旧「日历播报」）。
    mocks.submitInternalCandidate.mockReturnValue({ ok: true, idempotent: true, candidate: { id: 'cand-ox-2', status: 'pending_gate' } })
    const broadcast = writer!({
      pool: 'material', contentKind: 'text', text: '发布前播报素材', title: 'CPI · 美国', sourceKind: 'analysis',
      sourceRef: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z', sourceLabel: '丑牛 · 日历播报',
      sourcePublishedAt: 2000, providerKind: 'agent', providerId: 'zodiac-ox', providerLabel: '丑牛 · 日历播报',
      eventAt: 2000, idempotencyKey: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z'
    })
    expect(broadcast).toEqual({ ok: true, candidate: { id: 'cand-ox-2', status: 'pending_gate' }, idempotent: true })
    expect(mocks.submitInternalCandidate).toHaveBeenLastCalledWith({
      pool: 'material', text: '发布前播报素材', title: 'CPI · 美国',
      sourceRef: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z',
      sourceLabel: '丑牛 · 事件监听台', providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台',
      sourcePublishedAt: 2000, eventAt: 2000
    })
    // 写失败/抛错只回结果不抛，由 event-watch 记日志。
    mocks.submitInternalCandidate.mockReturnValue({ ok: false, reason: 'invalid-shape', detail: 'text' })
    expect(writer!({ pool: 'view', contentKind: 'text', text: '', sourceKind: 'analysis', sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN', sourceLabel: 'x', sourcePublishedAt: 1000, providerKind: 'agent', providerId: 'zodiac-ox', providerLabel: 'x', eventAt: 900, idempotencyKey: 'k' })).toEqual({ ok: false, reason: 'invalid-shape', detail: 'text' })
    mocks.submitInternalCandidate.mockImplementation(() => { throw new Error('store-down') })
    expect(writer!({ pool: 'view', contentKind: 'text', text: '卡', sourceKind: 'analysis', sourceRef: 'r', sourceLabel: 'x', sourcePublishedAt: 1000, providerKind: 'agent', providerId: 'zodiac-ox', providerLabel: 'x', eventAt: 900, idempotencyKey: 'k' })).toEqual({ ok: false, reason: 'threw', detail: 'store-down' })
  })
})
