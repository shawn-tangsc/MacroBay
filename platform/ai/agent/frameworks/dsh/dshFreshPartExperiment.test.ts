import { describe, expect, it, vi } from 'vitest'

import {
  FRESH_PART_DELAY_MS,
  FRESH_PART_EXPERIMENT_ENV,
  FRESH_PART_BEFORE_TASK_ENV,
  createFreshPartExperiment,
  isFreshPartExperimentEnabled,
  freshPartBeforeRunEnabled
} from './dshFreshPartExperiment.ts'

type Timer = { run: () => Promise<void> | void; delayMs: number }

function harness(input: {
  enabled: boolean
  botName?: string | undefined
  botId?: string | undefined
  outcome?: Awaited<ReturnType<Parameters<typeof createFreshPartExperiment>[0]['startFreshPart']>>
  throwOnStart?: boolean
} = { enabled: true }) {
  const timers: Timer[] = []
  const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
  const findBotId = vi.fn(async () => ('botId' in input ? input.botId : 'session-snake'))
  const startFreshPart = vi.fn(async () => {
    if (input.throwOnStart === true) throw new Error('transport blew up')
    return input.outcome ?? { ok: true as const, sessionId: 'session-fresh-1' }
  })
  const experiment = createFreshPartExperiment({
    enabled: input.enabled,
    botName: 'botName' in input ? input.botName : '巳蛇 · 新闻编辑部',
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

describe('换 part 实验（默认关）', () => {
  it('a 开关关 → 一次调用都不发、也不排定时器', async () => {
    const h = harness({ enabled: false })
    h.experiment.noteDelivered({ state: 'delivered' })
    await h.runAll()

    expect(h.timers).toEqual([])
    expect(h.findBotId).not.toHaveBeenCalled()
    expect(h.startFreshPart).not.toHaveBeenCalled()
    expect(h.logs).toEqual([])
  })

  it('b 开关开 + 投递成功 → 5 秒后按名字找到那只，调一次并记 botName/ok/sessionId', async () => {
    const h = harness({ enabled: true })
    h.experiment.noteDelivered({ state: 'delivered' })

    expect(h.timers).toHaveLength(1)
    expect(h.timers[0]?.delayMs).toBe(FRESH_PART_DELAY_MS)
    // 排上之后立刻调？不：延时任务还没跑
    expect(h.startFreshPart).not.toHaveBeenCalled()

    await h.runAll()
    expect(h.findBotId).toHaveBeenCalledWith('巳蛇 · 新闻编辑部')
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.startFreshPart).toHaveBeenCalledWith('session-snake')
    expect(h.logs).toEqual([
      { event: 'dsh.fresh-part', fields: { botName: '巳蛇 · 新闻编辑部', ok: true, sessionId: 'session-fresh-1' } }
    ])
  })

  it('c startFreshPart 失败 → 只记日志，不抛、不重试', async () => {
    const h = harness({ enabled: true, outcome: { ok: false, code: 'dsh-part-busy' } })
    h.experiment.noteDelivered({ state: 'delivered' })
    await h.runAll()

    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.logs[0]?.fields).toEqual({ botName: '巳蛇 · 新闻编辑部', ok: false, code: 'dsh-part-busy' })
  })

  it('打开会抛异常的传输层也只记一条 fresh-part-threw', async () => {
    const h = harness({ enabled: true, throwOnStart: true })
    h.experiment.noteDelivered({ state: 'delivered' })
    await h.runAll()

    expect(h.logs[0]?.fields).toMatchObject({ ok: false, code: 'fresh-part-threw' })
  })

  it('名字找不到（改过名/还没建）→ bot-not-found，一次都不调', async () => {
    const h = harness({ enabled: true, botId: undefined })
    h.experiment.noteDelivered({ state: 'delivered' })
    await h.runAll()

    expect(h.startFreshPart).not.toHaveBeenCalled()
    expect(h.logs[0]?.fields).toMatchObject({ ok: false, code: 'bot-not-found' })
  })

  it('不是 delivered（重复/跳过/失败）→ 什么都不做', async () => {
    const h = harness({ enabled: true })
    h.experiment.noteDelivered({ state: 'duplicate' })
    h.experiment.noteDelivered({ state: 'skipped', reason: 'active-dispatch' })
    h.experiment.noteDelivered({ state: 'failed', code: 'delivery-rate-limited' })
    await h.runAll()

    expect(h.timers).toEqual([])
    expect(h.startFreshPart).not.toHaveBeenCalled()
  })

  it('开关解析：只有显式的真值才开', () => {
    expect(isFreshPartExperimentEnabled({})).toBe(false)
    expect(isFreshPartExperimentEnabled({ [FRESH_PART_EXPERIMENT_ENV]: '0' })).toBe(false)
    for (const value of ['1', 'true', 'TRUE', 'yes', 'on']) {
      expect(isFreshPartExperimentEnabled({ [FRESH_PART_EXPERIMENT_ENV]: value })).toBe(true)
    }
  })

  it('d 新闻线开关默认开；显式关闭值才关（链中途不换仍由新闻轮次边界守卫）', () => {
    expect(freshPartBeforeRunEnabled({})).toBe(true)
    for (const value of ['0', 'false', 'FALSE', 'no', 'off', ' off ']) {
      expect(freshPartBeforeRunEnabled({ [FRESH_PART_BEFORE_TASK_ENV]: value })).toBe(false)
    }
    for (const value of ['1', 'true', 'yes', 'on']) {
      expect(freshPartBeforeRunEnabled({ [FRESH_PART_BEFORE_TASK_ENV]: value })).toBe(true)
    }
  })

  it('e 两条实验的开关互不影响：巳蛇那条打开不会改变新闻线开关', () => {
    expect(freshPartBeforeRunEnabled({ [FRESH_PART_EXPERIMENT_ENV]: '1' })).toBe(true)
    expect(freshPartBeforeRunEnabled({ [FRESH_PART_EXPERIMENT_ENV]: '1', [FRESH_PART_BEFORE_TASK_ENV]: '0' })).toBe(false)
    expect(freshPartBeforeRunEnabled({ [FRESH_PART_BEFORE_TASK_ENV]: '1' })).toBe(true)
  })
})
