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
    botName: '申猴 · 重点舆情',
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

describe('申猴：一单结束换干净 part（默认关）', () => {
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

    expect(h.findBotId).toHaveBeenCalledWith('申猴 · 重点舆情')
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.startFreshPart).toHaveBeenCalledWith('session-monkey')
    expect(h.logs).toEqual([{
      event: 'bypass-embed.fresh-part',
      fields: { botName: '申猴 · 重点舆情', ok: true, sessionId: 'session-fresh-monkey' }
    }])
  })

  it('新闻实验用独立环境变量：只打开巳蛇那条不会让申猴动', async () => {
    const h = harness({ env: { [FRESH_PART_EXPERIMENT_ENV]: '1' } })
    noteNewsAnalysisFinished()
    await h.runAll()

    expect(h.timers).toEqual([])
    expect(h.startFreshPart).not.toHaveBeenCalled()

    const on = harness({ env: { [FRESH_PART_NEWS_EXPERIMENT_ENV]: '1' } })
    noteNewsAnalysisFinished()
    expect(on.timers).toHaveLength(1)
  })

  it('new-part 忙/失败 → 只记日志，不重试、不抛', async () => {
    const h = harness({ enabled: true, outcome: { ok: false, code: 'dsh-part-busy' } })
    noteNewsAnalysisFinished()
    await h.runAll()

    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.timers).toEqual([])
    expect(h.logs).toEqual([{
      event: 'bypass-embed.fresh-part',
      fields: { botName: '申猴 · 重点舆情', ok: false, code: 'dsh-part-busy' }
    }])
  })
})
