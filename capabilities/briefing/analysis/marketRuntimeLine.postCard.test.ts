/**
 * §9.45 平台分析运行时：成功落库后调用可选 recordAnalysisPostCard({run, summary})。
 * 有 postCard 调写口；无 postCard 不调；写口抛错/拒绝只日志、不改分析成功。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@capabilities/market-open', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capabilities/market-open')>()
  return {
    ...actual,
    isStrategyCallOutput: vi.fn(() => false),
    isIntradayReviewOutput: vi.fn(() => false),
    publishDailyStrategyVerdict: vi.fn(),
    dailyStrategyAnalysisOutputOf: vi.fn(),
    recordIntradayReviewResult: vi.fn(),
    intradayReviewAnalysisOutputOf: vi.fn(),
    notifyMarketOpenIntradayAlert: vi.fn(async () => false)
  }
})

import {
  dailyStrategyAnalysisOutputOf,
  intradayReviewAnalysisOutputOf,
  isIntradayReviewOutput,
  isStrategyCallOutput,
  publishDailyStrategyVerdict,
  recordIntradayReviewResult
} from '@capabilities/market-open'
import { marketRuntimeLine } from './marketRuntimeLine'
import { sanitizeSummary } from '@platform/ai/analysis-run/read/marketAnalysisTimelineSanitizers'

const summaryOutput = {
  conclusion: { direction: 'undecided', summary: '判断', change: '', causalChain: '', conditions: [], macro: null, evidenceStrength: null, dataGaps: [] },
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: []
}
const run = {
  id: 'mi-ar-postcard-test', eventGroupId: 'eg-postcard-test', triggerKey: 'signal.postcard.test',
  queuedAt: '2026-12-26T00:00:00.000Z', analysisKind: 'market', analysisPhase: 'analysis', moduleId: null, triggerEventKey: null
} as never

const makeDeps = () => {
  const commit = vi.fn()
  const hook = vi.fn()
  const log = vi.fn()
  const deps = {
    repository: {
      getEventGroup: () => ({ currentSummaryId: null }),
      commitSuccessfulAnalysis: commit,
      latestSummaryVersion: () => 0,
      recordPushOutcome: vi.fn(),
      triggerReasonOf: () => undefined
    },
    snapshot: { asOf: '2026-12-26T00:00:00.000Z', facts: [], evidenceRefs: [] },
    now: '2026-12-26T00:00:00.000Z',
    idFactory: () => 'id-postcard-test',
    recordAnalysisPostCard: hook,
    logPushDiagnostic: log
  }
  return { deps: deps as never, commit, hook, log }
}

beforeEach(() => {
  vi.mocked(isStrategyCallOutput).mockReturnValue(false)
  vi.mocked(isIntradayReviewOutput).mockReturnValue(false)
  vi.mocked(publishDailyStrategyVerdict).mockReset()
  vi.mocked(recordIntradayReviewResult).mockReset()
  vi.mocked(dailyStrategyAnalysisOutputOf).mockReset()
  vi.mocked(intradayReviewAnalysisOutputOf).mockReset()
})

describe('§9.45 recordAnalysisPostCard 钩子', () => {
  it('正常分支带 postCard：成功落库后调写口，摘要与 run 原样传入', async () => {
    const { deps, commit, hook } = makeDeps()
    const output = { ...summaryOutput, postCard: { text: '观点卡正文' } }
    await marketRuntimeLine.persist(run, output as never, deps)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledTimes(1)
    const input = hook.mock.calls[0]![0] as { run: unknown; summary: { postCard?: { text: string } } }
    expect(input.run).toBe(run)
    expect(input.summary.postCard).toEqual({ text: '观点卡正文' })
  })

  it('无 postCard / 空 postCard：不调写口（旧输出照常成功）', async () => {
    const { deps, commit, hook } = makeDeps()
    await marketRuntimeLine.persist(run, summaryOutput as never, deps)
    await marketRuntimeLine.persist(run, { ...summaryOutput, postCard: { text: '   ' } } as never, deps)
    expect(commit).toHaveBeenCalledTimes(2)
    expect(hook).toHaveBeenCalledTimes(0)
  })

  it('写口抛错或 Promise 拒绝只记日志，不改分析成功（落库已成功）', async () => {
    const first = makeDeps()
    first.hook.mockImplementation(() => { throw new Error('candidate-store-down') })
    await expect(marketRuntimeLine.persist(run, { ...summaryOutput, postCard: { text: '卡' } } as never, first.deps)).resolves.toBeUndefined()
    expect(first.commit).toHaveBeenCalledTimes(1)
    expect(first.log).toHaveBeenCalledWith(expect.objectContaining({ marker: 'MI_ANALYSIS_POST_CARD_FAILED', stage: 'post-card' }))

    const second = makeDeps()
    second.hook.mockImplementation(async () => { throw new Error('write-rejected') })
    await marketRuntimeLine.persist(run, { ...summaryOutput, postCard: { text: '卡' } } as never, second.deps)
    await Promise.resolve(); await Promise.resolve()
    expect(second.commit).toHaveBeenCalledTimes(1)
    expect(second.log).toHaveBeenCalledWith(expect.objectContaining({ marker: 'MI_ANALYSIS_POST_CARD_FAILED', error: 'Error:write-rejected' }))
  })

  it('daily-strategy 分支：输出带 postCard 时摘要带上它并调写口', async () => {
    const { deps, commit, hook } = makeDeps()
    vi.mocked(isStrategyCallOutput).mockReturnValue(true)
    vi.mocked(publishDailyStrategyVerdict).mockResolvedValue({ revision: {} } as never)
    vi.mocked(dailyStrategyAnalysisOutputOf).mockReturnValue(summaryOutput as never)
    await marketRuntimeLine.persist(run, { strategyCall: {}, postCard: { text: '定调观点卡' } } as never, deps)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledTimes(1)
    expect((hook.mock.calls[0]![0] as { summary: { postCard?: { text: string } } }).summary.postCard).toEqual({ text: '定调观点卡' })
  })

  it('读取白名单接受可选 postCard（旧记录没有照读）', () => {
    const base = {
      id: 'mi-as-postcard', schemaVersion: 3, analysisKind: 'market', analysisRunId: 'mi-ar-1',
      eventGroupId: 'mi-eg-1', version: 1, proseLanguage: 'zh-CN',
      conclusion: {
        direction: 'range', summary: '判断。', change: '变化。', causalChain: '起因 → 机制。',
        conditions: [], macro: null, evidenceStrength: null, dataGaps: []
      },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['e1'],
      createdAt: '2026-12-26T00:00:00.000Z'
    }
    expect(sanitizeSummary(base)).toBeDefined()
    expect(sanitizeSummary({ ...base, postCard: { text: '观点卡正文' } })).toBeDefined()
  })

  it('intraday-review 分支：输出带 postCard 时摘要带上它并调写口', async () => {
    const { deps, commit, hook } = makeDeps()
    vi.mocked(isIntradayReviewOutput).mockReturnValue(true)
    vi.mocked(recordIntradayReviewResult).mockReturnValue({ state: 'updated', review: {}, anomalies: [] } as never)
    vi.mocked(intradayReviewAnalysisOutputOf).mockReturnValue(summaryOutput as never)
    await marketRuntimeLine.persist(run, { intradayReview: {}, postCard: { text: '复判观点卡' } } as never, deps)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledTimes(1)
    expect((hook.mock.calls[0]![0] as { summary: { postCard?: { text: string } } }).summary.postCard).toEqual({ text: '复判观点卡' })
  })
})
