import { describe, expect, it, vi } from 'vitest'

const begin = vi.fn()
const end = vi.fn()
vi.mock('@platform/ai/agent/frameworks/dsh/dshToolLedger', () => ({
  beginAnalysisToolLedger: (input: unknown) => begin(input),
  endAnalysisToolLedger: () => end()
}))

const rounds = vi.fn()
vi.mock('./newsInterpretationRoundsRun', () => ({
  runNewsInterpretationRounds: (input: unknown) => rounds(input)
}))

import { newsRoundsWiringOf } from './analysisNewsRoundsWiring'
import { analysisToolBudgetPolicy } from '@platform/ai/analysis-run'
const catalog = { get: () => undefined } as never

/**
 * 工具预算的接线（用户 2026-12-12：申猴是带工具的 agent）。
 *
 * 守三件能反向变红的事：
 * 1. 一次新闻解读开始前开账、结束后**一定**撤账（失败/抛错也不许留脏账给下一单）；
 * 2. 预算数字只用产品那一份 `analysisToolBudgetPolicy`，不在接线处另写 3/2/1；
 * 3. 不是新闻线就不开账——普通市场分析不该多出一本账。
 */
const newsRun = { id: 'mi-ar-1', analysisKind: 'news' as const }
const authorInvocation = { invokeText: vi.fn(async () => ({ text: 'ok' })) }
const snapshot = { id: 'snap-1', facts: [] } as never

describe('新闻解读的工具预算账', () => {
  it('开始前开账并带上这一次的运行号与唯一那份预算，结束后撤账', async () => {
    const order: string[] = []
    begin.mockImplementation(() => order.push('begin'))
    end.mockImplementation(() => order.push('end'))
    rounds.mockImplementation(async () => {
      order.push('run')
      return { ok: true, paragraphs: { summary: 'a', change: 'b', causalChain: 'c' }, body: {}, calls: 3 }
    })

    const outcome = await newsRoundsWiringOf({ run: newsRun, catalog: catalog, authorInvocation, snapshot, timeoutMs: 1_000 })

    expect(outcome).toMatchObject({ ok: true, calls: 3 })
    expect(begin).toHaveBeenCalledWith({
      runId: 'mi-ar-1',
      budget: analysisToolBudgetPolicy,
      allowedTools: expect.any(Array)
    })
    expect(order).toEqual(['begin', 'run', 'end'])
  })

  it('这一跑抛错也要把账撤掉', async () => {
    end.mockClear()
    begin.mockClear()
    rounds.mockImplementation(async () => { throw new Error('boom') })

    await expect(newsRoundsWiringOf({ run: newsRun, catalog: catalog, authorInvocation, snapshot, timeoutMs: 1_000 })).rejects.toThrow('boom')
    expect(begin).toHaveBeenCalledTimes(1)
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('不是新闻线就不开账：市场分析照旧，不多一本账', async () => {
    begin.mockClear()
    end.mockClear()
    rounds.mockClear()

    const outcome = await newsRoundsWiringOf({
      run: { id: 'mi-ar-2', analysisKind: 'market' }, catalog: catalog, authorInvocation, snapshot, timeoutMs: 1_000
    })

    expect(outcome).toBeUndefined()
    expect(begin).not.toHaveBeenCalled()
    expect(rounds).not.toHaveBeenCalled()
  })

  it('在车道上排队期间不开账：账本属于真正跑到的那一单', async () => {
    begin.mockClear()
    end.mockClear()
    rounds.mockClear()
    rounds.mockImplementation(async () => {
      return { ok: true, paragraphs: { summary: 'a', change: 'b', causalChain: 'c' }, body: {}, calls: 1 }
    })
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const queuedAuthor = {
      invokeText: vi.fn(async () => ({ ok: true, text: 'ok' })),
      runInConversationLane: async <T>(_workKey: string, task: () => Promise<T>): Promise<T> => {
        await gate
        return task()
      }
    }

    const pending = newsRoundsWiringOf({ run: newsRun, catalog: catalog, authorInvocation: queuedAuthor, snapshot, timeoutMs: 1_000 })
    await Promise.resolve()
    expect(begin).not.toHaveBeenCalled()
    expect(rounds).not.toHaveBeenCalled()

    release?.()
    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(begin).toHaveBeenCalledTimes(1)
    expect(end).toHaveBeenCalledTimes(1)
  })
})
