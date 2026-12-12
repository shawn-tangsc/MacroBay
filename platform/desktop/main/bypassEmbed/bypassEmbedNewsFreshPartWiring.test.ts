import { afterEach, describe, expect, it, vi } from 'vitest'

import { FRESH_PART_EXPERIMENT_ENV, FRESH_PART_NEWS_EXPERIMENT_ENV } from './bypassEmbedFreshPartExperiment'
import {
  noteNewsAnalysisFinished,
  setNewsAnalysisFinishedSink,
  wireNewsFreshPartExperiment
} from './bypassEmbedNewsFreshPartWiring'

type Timer = { run: () => Promise<void> | void; delayMs: number }

afterEach(() => {
  setNewsAnalysisFinishedSink(undefined)
})

function harness(input: { enabled?: boolean; env?: Record<string, string | undefined>; outcome?: { ok: true; sessionId: string } | { ok: false; code: string } } = {}) {
  const timers: Timer[] = []
  const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
  const startFreshPart = vi.fn(async () => input.outcome ?? { ok: true as const, sessionId: 'session-fresh-monkey' })
  const findBotId = vi.fn(async () => 'session-monkey')
  const experiment = wireNewsFreshPartExperiment({
    ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
    ...(input.env === undefined ? {} : { env: input.env }),
    botName: '申猴 · 情报黑市',
    findBotId,
    startFreshPart,
    log: (event, fields) => { logs.push({ event, fields }) },
    schedule: (run, delayMs) => {
      const timer = { run, delayMs }
      timers.push(timer)
      return timer
    }
  })
  return {
    experiment,
    timers,
    logs,
    findBotId,
    startFreshPart,
    async runAll() {
      for (const timer of [...timers]) {
        timers.splice(timers.indexOf(timer), 1)
        await timer.run()
      }
    }
  }
}

describe('申猴：一单结束换干净 part（默认开，可用 =0 关）', () => {
  it('开关关着 → 一单结束也不排定时器、不调 new-part', async () => {
    const h = harness({ enabled: false })
    noteNewsAnalysisFinished()
    await h.runAll()

    expect(h.timers).toEqual([])
    expect(h.startFreshPart).not.toHaveBeenCalled()
    expect(h.logs).toEqual([])
  })

  it('开关打开 → 一单结束排一次、按名字找到申猴、调一次并记日志', async () => {
    const h = harness({ enabled: true })
    noteNewsAnalysisFinished()

    expect(h.timers).toHaveLength(1)
    expect(h.startFreshPart).not.toHaveBeenCalled()
    await h.runAll()

    expect(h.findBotId).toHaveBeenCalledWith('申猴 · 情报黑市')
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.startFreshPart).toHaveBeenCalledWith('session-monkey')
    expect(h.logs).toEqual([{
      event: 'bypass-embed.fresh-part',
      fields: { botName: '申猴 · 情报黑市', ok: true, sessionId: 'session-fresh-monkey' }
    }])
  })

  it('新闻实验默认开，用 =0 关；与巳蛇那条环境变量互不影响', () => {
    // 用户 2026-12-12 要做「每分析完一次就 new-part 一次」这个实验，所以默认改为开。
    const byDefault = harness({ env: {} })
    noteNewsAnalysisFinished()
    expect(byDefault.timers).toHaveLength(1)

    const off = harness({ env: { [FRESH_PART_NEWS_EXPERIMENT_ENV]: '0' } })
    noteNewsAnalysisFinished()
    expect(off.timers).toEqual([])
    expect(off.startFreshPart).not.toHaveBeenCalled()

    // 只设巳蛇那条变量，申猴仍按自己的默认（开）走——两条实验各自回滚。
    const snakeOnly = harness({ env: { [FRESH_PART_EXPERIMENT_ENV]: '1' } })
    noteNewsAnalysisFinished()
    expect(snakeOnly.timers).toHaveLength(1)
  })

  it('new-part 忙/失败 → 只记日志，不重试、不抛', async () => {
    const h = harness({ enabled: true, outcome: { ok: false, code: 'dsh-part-busy' } })
    noteNewsAnalysisFinished()
    await h.runAll()

    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.timers).toEqual([])
    expect(h.logs).toEqual([{
      event: 'bypass-embed.fresh-part',
      fields: { botName: '申猴 · 情报黑市', ok: false, code: 'dsh-part-busy' }
    }])
  })
})
