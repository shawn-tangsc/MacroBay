import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import { resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'

import { createHotTopicsAgentTaskRunner } from './hotTopicsAgentTask'
import { monkeyJuniorTaskOf, resetMonkeyJuniorTasksForTests } from './monkeyJuniorTaskRegistry'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function harness(agentId: string, squadTaskKind?: 'hot-topics' | 'blogger-lead' | 'blogger-value') {
  let fresh = 0
  const events: string[] = []
  const sessions: string[] = []
  const startFreshPart = vi.fn(async (request: { botId: string }) => {
    fresh += 1
    const sessionId = `${agentId}-session-${fresh}`
    sessions.push(sessionId)
    events.push(`fresh:${sessionId}`)
    return { state: 'started' as const, sessionId }
  })
  const invoke = vi.fn(async (request: { botId: string; idempotencyKey: string; sessionId?: string; text: string }) => {
    events.push(`call:${request.sessionId ?? 'none'}:${request.text}`)
    return {
      outcome: { state: 'completed' as const, runId: 'dsh-run-1', text: `ok:${request.text}` },
      runId: 'dsh-run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
    }
  })
  const invocation = createAnalysisInvocation({
    resolveRuntime: async () => ({ botId: agentId, port: { startFreshPart, invoke } as never }),
    timeoutMs: 1_000,
    buildTaskMessages: () => [],
    freshPartBeforeRun: true
  })
  const runner = createHotTopicsAgentTaskRunner({
    agentId,
    runPrefix: 'square-hot-topics',
    invocation,
    ...(squadTaskKind === undefined ? {} : { squadTaskKind })
  })
  return { runner, events, sessions, startFreshPart, invoke }
}

const askText = (text: string) => [{ role: 'user' as const, content: text }]

afterEach(() => {
  resetNewsRunContextForTest()
  resetMonkeyJuniorTasksForTests()
})

describe('createHotTopicsAgentTaskRunner：一任务一段、各问共用', () => {
  it('starts one fresh part before the first question and sends every question of the task to that same session', async () => {
    const h = harness('zodiac-monkey-fetch')
    const answers = await h.runner.run('classify', async () => [
      await h.runner.ask(askText('q1')),
      await h.runner.ask(askText('q2')),
      await h.runner.ask(askText('q3'))
    ])
    expect(answers.every((answer) => answer.ok)).toBe(true)
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.startFreshPart.mock.calls[0]![0].botId).toBe('zodiac-monkey-fetch')
    expect(h.events).toEqual([
      'fresh:zodiac-monkey-fetch-session-1',
      'call:zodiac-monkey-fetch-session-1:q1',
      'call:zodiac-monkey-fetch-session-1:q2',
      'call:zodiac-monkey-fetch-session-1:q3'
    ])
    // 同一个任务的 taskId 用 `${runId}:qN`，平台 runKeyOf 按 runId 记账。
    const taskIds = h.invoke.mock.calls.map((call) => /^text:(.+):\d+:\d+$/.exec(call[0].idempotencyKey)![1]!)
    expect(taskIds[0]).toMatch(/^square-hot-topics:classify:\d+-\d+:q1$/)
    expect(taskIds[1]).toBe(taskIds[0]!.replace(/:q1$/, ':q2'))
    expect(taskIds[2]).toBe(taskIds[0]!.replace(/:q1$/, ':q3'))
  })

  it('starts a new fresh part for the next task and never sends it to the previous session', async () => {
    const h = harness('zodiac-monkey-fetch')
    await h.runner.run('classify', async () => {
      await h.runner.ask(askText('c1'))
      await h.runner.ask(askText('c2'))
    })
    await h.runner.run('patrol', async () => {
      await h.runner.ask(askText('p1'))
      await h.runner.ask(askText('p2'))
    })
    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
    expect(h.events).toEqual([
      'fresh:zodiac-monkey-fetch-session-1',
      'call:zodiac-monkey-fetch-session-1:c1',
      'call:zodiac-monkey-fetch-session-1:c2',
      'fresh:zodiac-monkey-fetch-session-2',
      'call:zodiac-monkey-fetch-session-2:p1',
      'call:zodiac-monkey-fetch-session-2:p2'
    ])
  })

  it('does not start the next task until the previous whole task chain releases the bot lane', async () => {
    const h = harness('zodiac-monkey-fetch')
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const first = h.runner.run('classify', async () => {
      await h.runner.ask(askText('first-q1'))
      await gate
      await h.runner.ask(askText('first-q2'))
    })
    await sleep(5)
    const second = h.runner.run('patrol', async () => {
      await h.runner.ask(askText('second-q1'))
    })
    await sleep(5)
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.events).toEqual([
      'fresh:zodiac-monkey-fetch-session-1',
      'call:zodiac-monkey-fetch-session-1:first-q1'
    ])
    release()
    await Promise.all([first, second])
    expect(h.events).toEqual([
      'fresh:zodiac-monkey-fetch-session-1',
      'call:zodiac-monkey-fetch-session-1:first-q1',
      'call:zodiac-monkey-fetch-session-1:first-q2',
      'fresh:zodiac-monkey-fetch-session-2',
      'call:zodiac-monkey-fetch-session-2:second-q1'
    ])
  })

  it('two different bots run their tasks concurrently without waiting on each other', async () => {
    const hot = harness('zodiac-monkey-fetch')
    const digest = harness('zodiac-monkey-digest')
    const gates: Array<() => void> = []
    const gateOf = () => new Promise<void>((resolve) => { gates.push(resolve) })
    const hotGate = gateOf()
    const digestGate = gateOf()
    const hotTask = hot.runner.run('lead', async () => { await hot.runner.ask(askText('hot')); await hotGate })
    const digestTask = digest.runner.run('lead', async () => { await digest.runner.ask(askText('digest')); await digestGate })
    await sleep(10)
    expect(hot.startFreshPart).toHaveBeenCalledTimes(1)
    expect(digest.startFreshPart).toHaveBeenCalledTimes(1)
    for (const release of gates) release()
    await Promise.all([hotTask, digestTask])
    expect(hot.invoke).toHaveBeenCalledTimes(1)
    expect(digest.invoke).toHaveBeenCalledTimes(1)
  })

  it('squadTaskKind registers the main-duty task after entering the lane and clears it on finish/throw', async () => {
    const h = harness('zodiac-monkey-fetch', 'hot-topics')
    await h.runner.run('classify', async () => {
      expect(monkeyJuniorTaskOf('zodiac-monkey-fetch')).toMatchObject({ kind: 'hot-topics', label: 'classify' })
    })
    expect(monkeyJuniorTaskOf('zodiac-monkey-fetch')).toBeUndefined()
    await expect(h.runner.run('patrol', async () => {
      expect(monkeyJuniorTaskOf('zodiac-monkey-fetch')).toMatchObject({ kind: 'hot-topics', label: 'patrol' })
      throw new Error('model down')
    })).rejects.toThrow('model down')
    expect(monkeyJuniorTaskOf('zodiac-monkey-fetch')).toBeUndefined()
    // 不入登记时（未传 squadTaskKind）不写任务登记
    const plain = harness('zodiac-monkey-digest')
    await plain.runner.run('value', async () => {
      expect(monkeyJuniorTaskOf('zodiac-monkey-digest')).toBeUndefined()
    })
  })
})
