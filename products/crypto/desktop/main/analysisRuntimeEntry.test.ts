import { afterEach, describe, expect, it, vi } from 'vitest'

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
  registerMarketAnalysisRuntime: mocks.registerRuntime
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
})

describe('analysisRuntimeEntry late bindings', () => {
  it('建出 AR 运行时后把 repository/requestSignalAnalysis/baseline/log 交给新闻晚绑定入口', async () => {
    await import('./analysisRuntimeEntry')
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
})
