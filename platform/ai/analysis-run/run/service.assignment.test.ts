import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun } from '../contracts/analysisRun'
import { createAnalysisRunService, type AnalysisAuthorAssignInput } from './service'

const lineFor = () => ({ promptVersion: 'p1', skillVersion: 's1', outputSchemaVersion: 1 as const })

function enqueueInput(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    analysisKind: 'news' as const,
    moduleId: 'news-sentiment',
    eventGroupId: 'mi-eg-1',
    snapshotId: 'mi-es-1',
    snapshotHash: 'h1',
    analysisPhase: 'initial' as const,
    triggerKey: 'signal.news-sentiment.strong-story',
    ...overrides
  }
}

function setup(assign?: (input: AnalysisAuthorAssignInput) => string | null | undefined) {
  const runs: AnalysisRun[] = []
  let seq = 0
  const repository = {
    enqueueRun: vi.fn((run: AnalysisRun) => { runs.push(run); return { created: true, run } }),
    getRun: (id: string) => runs.find((run) => run.id === id),
    listRuns: () => [...runs],
    updateRunStatus: () => false
  }
  const service = createAnalysisRunService(
    { repository, now: () => '2026-12-25T12:00:00.000Z', idFactory: () => `mi-ar-${++seq}` },
    {
      policy: { version: 'v1', triggerLedgerIdPrefix: 'mi-ledger-', restartInitialWindowMs: 60_000 },
      lineFor,
      ...(assign === undefined ? {} : { assignAuthorForRun: assign })
    }
  )
  return { service, runs, repository }
}

describe('AnalysisRunService enqueue：作者池绑定与重试继承', () => {
  it('归新闻池的 run：入队时调选择钩子并绑定 returned agentId，随 run 落库', () => {
    const assign = vi.fn(() => 'zodiac-monkey-news-a')
    const { service, runs } = setup(assign)
    const result = service.enqueue(enqueueInput())
    expect(assign).toHaveBeenCalledWith(expect.objectContaining({
      analysisKind: 'news',
      moduleId: 'news-sentiment',
      triggerKey: 'signal.news-sentiment.strong-story',
      runs: []
    }))
    expect(result.run.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')
    expect(runs[0]!.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')
  })

  it('连续入队：钩子拿到包含上一条的 runs，可据此选下一位（负载不重复选同一空闲作者）', () => {
    const assign = vi.fn((input: AnalysisAuthorAssignInput) => {
      const busy = new Set(input.runs.filter(run => run.assignedAuthorAgentId).map(run => run.assignedAuthorAgentId))
      return busy.has('zodiac-monkey-news-a') ? 'zodiac-monkey-news-b' : 'zodiac-monkey-news-a'
    })
    const { service, runs } = setup(assign)
    expect(service.enqueue(enqueueInput()).run.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')
    expect(service.enqueue(enqueueInput({ eventGroupId: 'mi-eg-2' })).run.assignedAuthorAgentId).toBe('zodiac-monkey-news-b')
    expect(assign).toHaveBeenLastCalledWith(expect.objectContaining({ runs: expect.arrayContaining([runs[0]]) }))
  })

  it('重试继承原 run 的作者：不调选择钩子；原 run 未绑定（字段缺席）→ 新 run 也不绑定', () => {
    const assign = vi.fn(() => 'zodiac-monkey-news-a')
    const { service, runs } = setup(assign)
    const first = service.enqueue(enqueueInput())
    // 模拟首条失败，重试
    runs[0] = { ...first.run, status: 'failed' }
    assign.mockClear()
    const retry = service.enqueue(enqueueInput({ retryOfRunId: first.run.id, attempt: 2 }))
    expect(assign).not.toHaveBeenCalled()
    expect(retry.run.assignedAuthorAgentId).toBe('zodiac-monkey-news-a')

    // 原 run 字段缺席（迁移前的旧行）→ 继承不到，也不绑定
    runs.push({ ...first.run, id: 'mi-ar-old', assignedAuthorAgentId: undefined } as unknown as AnalysisRun)
    const oldRetry = service.enqueue(enqueueInput({ retryOfRunId: 'mi-ar-old', attempt: 2, eventGroupId: 'mi-eg-old' }))
    expect(oldRetry.run.assignedAuthorAgentId).toBeUndefined()
  })

  it('钩子返回 null（池里没作者）→ run 绑定写成 null（fail-closed，不回落）；不归池返回 undefined → 不写绑定', () => {
    const { service } = setup(() => null)
    expect(service.enqueue(enqueueInput()).run.assignedAuthorAgentId).toBeNull()

    const other = setup((input) => input.analysisKind === 'news' ? 'zodiac-monkey-news-a' : undefined)
    const nonNews = other.service.enqueue(enqueueInput({ analysisKind: 'market', moduleId: null, triggerKey: 'schedule.asia.open' }))
    expect('assignedAuthorAgentId' in nonNews.run).toBe(false)
  })

  it('没配选择钩子（别的装配）→ 不写绑定，行为不变', () => {
    const { service } = setup()
    expect('assignedAuthorAgentId' in service.enqueue(enqueueInput()).run).toBe(false)
  })
})
