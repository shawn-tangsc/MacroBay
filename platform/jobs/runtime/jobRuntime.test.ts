import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_RETRY_POLICY } from '../contracts/jobTypes'
import { createJobRunSqliteStore } from './jobRunSqliteStore'
import { createJobRuntime } from './jobRuntime'
import { projectJobSchedules } from './jobScheduleView'

/**
 * 有界冲刷：等一个**在内存里能观察到的**事实成立，不靠毫秒数。
 *
 * 假时钟下不能 `await setTimeout(0)`（不推进时钟就不返回），所以用 `advanceTimersByTimeAsync(0)`
 * 让出并冲刷微任务；最多 50 圈，超了就抛——状态没在变，报错比继续等有用。
 */
async function flushUntil(condition: () => boolean): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    if (condition()) return
    await vi.advanceTimersByTimeAsync(0)
  }
  if (condition()) return
  throw new Error('condition did not settle within bounded microtask flushes')
}

describe('jobRuntime terminal hook', () => {
  it('reports a finished run once, with the cause the consumer needs', async () => {
    const reported: Array<{ status: string; cause: string }> = []
    const runtime = createJobRuntime({ onRunTerminal: ({ run, cause }) => reported.push({ status: run.status, cause }) })
    runtime.registerHandler('ok', async () => {})
    runtime.registerHandler('boom', async () => {
      throw new Error('collector failed')
    })
    setSchedule(runtime, { audience: 'user' as const, id: 'job-ok', owner: 'platform', handlerId: 'ok', title: 'Ok', trigger: { kind: 'manual' }, payload: {} })
    setSchedule(runtime, { audience: 'user' as const, id: 'job-boom', owner: 'platform', handlerId: 'boom', title: 'Boom', trigger: { kind: 'manual' }, payload: {} })

    await runtime.enqueueManual('job-ok')
    await runtime.enqueueManual('job-boom')
    await vi.waitFor(() => expect(reported).toHaveLength(2))

    // A failed run is an `executed` outcome: that is what a "task failed" notification may report.
    expect(reported).toEqual([{ status: 'completed', cause: 'executed' }, { status: 'failed', cause: 'executed' }])
  })

  it('marks a run that never started as rejected instead of executed', async () => {
    const reported: Array<{ status: string; cause: string }> = []
    const runtime = createJobRuntime({ onRunTerminal: ({ run, cause }) => reported.push({ status: run.status, cause }) })
    const definition = {
      id: 'job-queued', owner: 'platform' as const, handlerId: 'noop', title: 'Queued',
      trigger: { kind: 'manual' as const }, payload: {}
    }
    runtime.registerHandler('noop', async () => {})
    setSchedule(runtime, definition)

    const run = runtime.createQueuedRun(definition)
    runtime.cancel(run.id)
    await vi.waitFor(() => expect(reported).toHaveLength(1))

    // Cancelled before the handler ran: not a task failure, so the consumer can skip it.
    expect(reported).toEqual([{ status: 'cancelled', cause: 'rejected' }])
  })

  it('reports a run settled by startup recovery as recovered, not as this process outcome', async () => {
    const reported: Array<{ status: string; cause: string }> = []
    const store = createJobRunSqliteStore(':memory:')
    const runtime = createJobRuntime({ store, onRunTerminal: ({ run, cause }) => reported.push({ status: run.status, cause }) })
    const definition = {
      id: 'job-stale', owner: 'platform' as const, handlerId: 'noop', title: 'Stale',
      trigger: { kind: 'manual' as const }, payload: {}
    }
    runtime.createQueuedRun(definition)
    runtime.recover()

    expect(reported).toEqual([{ status: 'cancelled', cause: 'recovered' }])
    store.close()
  })

  it('keeps scheduling when a terminal listener throws', async () => {
    const runtime = createJobRuntime({
      onRunTerminal: () => {
        throw new Error('listener exploded')
      }
    })
    const calls: string[] = []
    runtime.registerHandler('ok', async () => {
      calls.push('ran')
    })
    setSchedule(runtime, { audience: 'user' as const, id: 'job-ok', owner: 'platform', handlerId: 'ok', title: 'Ok', trigger: { kind: 'manual' }, payload: {} })

    await runtime.enqueueManual('job-ok')
    await vi.waitFor(() => expect(calls).toEqual(['ran']))
    runtime.registerHandler('ok2', async () => {
      calls.push('ran-again')
    })
    setSchedule(runtime, { audience: 'user' as const, id: 'job-ok-2', owner: 'platform', handlerId: 'ok2', title: 'Ok 2', trigger: { kind: 'manual' }, payload: {} })
    await runtime.enqueueManual('job-ok-2')
    await vi.waitFor(() => expect(calls).toEqual(['ran', 'ran-again']))
  })
})

/**
 * Test-local wrapper: the fixtures here are about "can this run", not about which audience the
 * definition belongs to, so they all register as a user-facing resource by default.
 */
function setSchedule(runtime: ReturnType<typeof createJobRuntime>, definition: Record<string, unknown> | object): void {
  runtime.setSchedule({ ...(definition as object), audience: 'user' } as never)
}

describe('jobRuntime', () => {
  /**
   * 类型能被 `as never` 之类绕开，注册这一步挡得住才是真的挡得住（`MI-11-R40`）。
   * 不设默认值的理由：默认可见会让内部维护任务悄悄出现在读者面前，默认隐藏会让真实任务悄悄消失。
   */
  it('refuses a scheduled definition that never declared its audience', () => {
    const runtime = createJobRuntime()
    runtime.registerHandler('noop', async () => {})

    expect(() => (runtime.setSchedule as (definition: unknown) => void)({
      id: 'job-undeclared',
      owner: 'platform',
      handlerId: 'noop',
      title: 'Undeclared',
      trigger: { kind: 'manual' },
      payload: {}
    })).toThrow(/must declare audience/)
  })

  it('registers handlers and enqueues manual jobs', async () => {
    const runtime = createJobRuntime()
    const calls: string[] = []

    runtime.registerHandler('echo', async (payload) => {
      calls.push(String(payload))
    })

    const definition = {
      id: 'job-echo',
      owner: 'capability' as const,
      capabilityId: 'sample-product',
      handlerId: 'echo',
      title: 'Echo',
      trigger: { kind: 'manual' as const },
      payload: 'hello'
    }

    setSchedule(runtime, definition)
    await runtime.enqueueManual('job-echo')

    await vi.waitFor(() => {
      expect(calls).toEqual(['hello'])
    })
  })

  it('executes cron schedules through the runtime and reschedules the next slot', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:10:30.000Z'))

    try {
      const runtime = createJobRuntime()
      const calls: string[] = []

      runtime.registerHandler('cron', async (payload) => {
        calls.push(String(payload))
      })

      setSchedule(runtime, { audience: 'user' as const,
        id: 'job-cron-runtime',
        owner: 'platform',
        handlerId: 'cron',
        title: 'Cron runtime',
        trigger: { kind: 'cron', expression: '15 * * * *' },
        payload: 'tick'
      })

      await vi.advanceTimersByTimeAsync(269_000)
      expect(calls).toEqual([])

      await vi.advanceTimersByTimeAsync(1_000)
      await flushUntil(() => calls.length === 1)
      expect(calls).toEqual(['tick'])
      expect(runtime.listRuns({ definitionId: 'job-cron-runtime' })).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(3_599_000)
      expect(calls).toEqual(['tick'])

      await vi.advanceTimersByTimeAsync(1_000)
      await flushUntil(() => calls.length === 2)
      expect(calls).toEqual(['tick', 'tick'])
      expect(runtime.listRuns({ definitionId: 'job-cron-runtime' })).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('recovers stale running jobs on startup', () => {
    const runtime = createJobRuntime()
    runtime.registerHandler('noop', async () => {})

    const definition = {
      id: 'job-stale',
      owner: 'platform' as const,
      handlerId: 'noop',
      title: 'Stale',
      trigger: { kind: 'manual' as const },
      payload: {}
    }

    setSchedule(runtime, definition)
    const run = runtime.createQueuedRun(definition)
    runtime.markRunningForTest(run.id)

    const recovered = runtime.recover()
    expect(recovered).toHaveLength(1)
    expect(recovered[0]?.status).toBe('failed')
  })

  it('settles runs left queued at startup, because the queue does not survive the process', () => {
    const runtime = createJobRuntime()
    runtime.registerHandler('noop', async () => {})

    const definition = {
      id: 'job-queued-at-restart',
      owner: 'capability' as const,
      capabilityId: 'sample-product',
      handlerId: 'noop',
      title: 'Queued',
      trigger: { kind: 'manual' as const },
      payload: {}
    }

    setSchedule(runtime, definition)
    const queued = runtime.createQueuedRun(definition)

    const recovered = runtime.recover()
    expect(recovered.map((run) => run.id)).toEqual([queued.id])
    expect(runtime.getRun(queued.id)?.status).toBe('cancelled')
    // Idempotent: the next startup has nothing left to settle.
    expect(runtime.recover()).toEqual([])
  })

  it('cancels a running job', async () => {
    const runtime = createJobRuntime()
    let observedAbort = false
    /** 等处理器真的进入再取消：等事实，不等 100ms。 */
    let markStarted: () => void = () => undefined
    const started = new Promise<void>((resolve) => { markStarted = resolve })

    runtime.registerHandler('wait', async (_payload, context) => {
      markStarted()
      await new Promise<void>((resolve) => {
        if (context.signal.aborted) { resolve(); return }
        context.signal.addEventListener('abort', () => resolve(), { once: true })
      })
      observedAbort = context.signal.aborted
    })

    const definition = {
      id: 'job-cancel',
      owner: 'platform' as const,
      handlerId: 'wait',
      title: 'Cancel',
      trigger: { kind: 'manual' as const },
      payload: {},
      retryPolicy: DEFAULT_RETRY_POLICY
    }

    setSchedule(runtime, definition)
    const run = await runtime.enqueueManual('job-cancel')
    await started
    runtime.cancel(run.id, {
      kind: 'cancelled',
      message: 'Cancelled by user.'
    })

    await vi.waitFor(() => {
      expect(runtime.getRun(run.id)?.status).toBe('cancelled')
    })
    expect(observedAbort).toBe(true)
    expect(runtime.getRun(run.id)?.lastError).toBe('Cancelled by user.')
  })

  it('cancels a queued job before execution starts', () => {
    const runtime = createJobRuntime()
    runtime.registerHandler('noop', async () => {})

    const definition = {
      id: 'job-queued-cancel',
      owner: 'platform' as const,
      handlerId: 'noop',
      title: 'Queued cancel',
      trigger: { kind: 'manual' as const },
      payload: {},
      retryPolicy: DEFAULT_RETRY_POLICY
    }

    setSchedule(runtime, definition)
    const run = runtime.createQueuedRun(definition)
    runtime.cancel(run.id, {
      kind: 'cancelled',
      message: 'Cancelled by user.'
    })

    expect(runtime.getRun(run.id)).toMatchObject({
      status: 'cancelled',
      lastError: 'Cancelled by user.'
    })
  })

  it('reports a bounded terminal wait timeout for a handler that never settles', async () => {
    vi.useFakeTimers()
    try {
      const runtime = createJobRuntime()
      runtime.registerHandler('never-settles', async () => {
        await new Promise<void>(() => undefined)
      })
      const run = await runtime.enqueueDefinition({
        id: 'job-terminal-wait-timeout',
        owner: 'platform',
        handlerId: 'never-settles',
        title: 'Terminal wait timeout',
        trigger: { kind: 'startup' },
        payload: {}
      })
      await flushUntil(() => runtime.getRun(run.id)?.status === 'running')

      const observation = runtime.waitForRunTerminal(run.id, { timeoutMs: 1_000 })
      await vi.advanceTimersByTimeAsync(1_000)

      await expect(observation).resolves.toEqual({ state: 'timeout' })
      expect(runtime.getRun(run.id)?.status).toBe('running')
      runtime.stopAll()
    } finally {
      vi.useRealTimers()
    }
  })

  it('releases a terminal wait when runtime shutdown interrupts a handler', async () => {
    const runtime = createJobRuntime()
    runtime.registerHandler('never-settles', async () => {
      await new Promise<void>(() => undefined)
    })
    const run = await runtime.enqueueDefinition({
      id: 'job-terminal-wait-shutdown',
      owner: 'platform',
      handlerId: 'never-settles',
      title: 'Terminal wait shutdown',
      trigger: { kind: 'startup' },
      payload: {}
    })
    await vi.waitFor(() => expect(runtime.getRun(run.id)?.status).toBe('running'))

    const observation = runtime.waitForRunTerminal(run.id)
    runtime.stopAll()

    await expect(observation).resolves.toEqual({ state: 'interrupted' })
  })

  it('releases a terminal wait when a queued concurrency wait is cancelled', async () => {
    const runtime = createJobRuntime()
    let releaseFirstRun: (() => void) | undefined
    runtime.registerHandler('serial', async (payload) => {
      if (payload === 'first') {
        await new Promise<void>((resolve) => {
          releaseFirstRun = resolve
        })
      }
    })
    await runtime.enqueueDefinition({
      id: 'job-terminal-wait-queued-first',
      owner: 'platform',
      handlerId: 'serial',
      title: 'Terminal wait queued first',
      trigger: { kind: 'manual' },
      payload: 'first',
      concurrencyKey: 'terminal-wait-lock'
    })
    const queuedRunPromise = runtime.enqueueDefinition({
      id: 'job-terminal-wait-queued-second',
      owner: 'platform',
      handlerId: 'serial',
      title: 'Terminal wait queued second',
      trigger: { kind: 'manual' },
      payload: 'second',
      concurrencyKey: 'terminal-wait-lock'
    })
    const queuedRun = await vi.waitFor(() => {
      const run = runtime.listRuns({ definitionId: 'job-terminal-wait-queued-second' })[0]
      expect(run?.status).toBe('queued')
      return run!
    })
    const observation = runtime.waitForRunTerminal(queuedRun.id)

    runtime.cancel(queuedRun.id)

    await expect(observation).resolves.toEqual({ state: 'interrupted' })
    releaseFirstRun?.()
    await queuedRunPromise
  })

  it('does not revive a cancelled queued run when a later executor turn starts', async () => {
    const runtime = createJobRuntime()
    const calls: string[] = []

    runtime.registerHandler('noop', async () => {
      calls.push('executed')
    })

    const definition = {
      id: 'job-cancelled-queued-run',
      owner: 'platform' as const,
      handlerId: 'noop',
      title: 'Cancelled queued run',
      trigger: { kind: 'manual' as const },
      payload: {},
      retryPolicy: DEFAULT_RETRY_POLICY
    }

    setSchedule(runtime, definition)
    const run = runtime.createQueuedRun(definition)
    runtime.cancel(run.id, {
      kind: 'cancelled',
      message: 'Cancelled by user.'
    })

    await runtime.enqueueDefinition({
      ...definition,
      id: 'job-cancelled-queued-run-next'
    })

    await vi.waitFor(() => {
      expect(calls).toEqual(['executed'])
    })
    expect(runtime.getRun(run.id)).toMatchObject({
      status: 'cancelled',
      lastError: 'Cancelled by user.'
    })
  })

  it('cancels a retrying run during backoff without starting the next attempt', async () => {
    vi.useFakeTimers()
    try {
      const runtime = createJobRuntime()
      let attempts = 0

      runtime.registerHandler('retrying', async () => {
        attempts += 1
        throw new Error('temporary')
      })

      const run = await runtime.enqueueDefinition({
        id: 'job-retrying-cancel',
        owner: 'platform',
        handlerId: 'retrying',
        title: 'Retrying cancel',
        trigger: { kind: 'manual' },
        payload: {},
        retryPolicy: {
          maxAttempts: 2,
          backoff: 'fixed',
          baseDelayMs: 1000,
          maxDelayMs: 1000
        }
      })

      await flushUntil(() => runtime.getRun(run.id)?.attempt === 2)
      expect(runtime.getRun(run.id)).toMatchObject({
        attempt: 2,
        status: 'running'
      })

      runtime.cancel(run.id, {
        kind: 'cancelled',
        message: 'Cancelled by user.'
      })

      // 取消会唤醒退避里的等待：不需要再推进假时钟，等终态这个事实即可。
      await flushUntil(() => runtime.getRun(run.id)?.status === 'cancelled')
      expect(runtime.getRun(run.id)).toMatchObject({
        status: 'cancelled',
        lastError: 'Cancelled by user.'
      })

      expect(attempts).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails a queued run when timeout elapses before the concurrency slot opens', async () => {
    vi.useFakeTimers()
    try {
      const runtime = createJobRuntime()
      let releaseFirstRun: (() => void) | null = null
      const payloads: string[] = []

      runtime.registerHandler('serial', async (payload) => {
        payloads.push(String(payload))
        if (payload === 'first') {
          await new Promise<void>((resolve) => {
            releaseFirstRun = () => {
              resolve()
            }
          })
        }
      })

      const firstRun = await runtime.enqueueDefinition({
        id: 'job-queued-timeout-first',
        owner: 'platform',
        handlerId: 'serial',
        title: 'Queued timeout first',
        trigger: { kind: 'manual' },
        payload: 'first',
        concurrencyKey: 'lock-1'
      })
      await flushUntil(() => runtime.getRun(firstRun.id)?.status === 'running')

      const secondRunPromise = runtime.enqueueDefinition({
        id: 'job-queued-timeout-second',
        owner: 'platform',
        handlerId: 'serial',
        title: 'Queued timeout second',
        trigger: { kind: 'manual' },
        payload: 'second',
        concurrencyKey: 'lock-1',
        timeoutMs: 100
      })

      await flushUntil(() => runtime.listRuns({ definitionId: 'job-queued-timeout-second' })[0]?.status === 'queued')

      await vi.advanceTimersByTimeAsync(100)
      const secondRun = await secondRunPromise
      await flushUntil(() => runtime.getRun(secondRun.id)?.status === 'failed')
      expect(runtime.getRun(secondRun.id)).toMatchObject({
        status: 'failed',
        lastError: 'Job timed out after 100ms.'
      })

      ;(releaseFirstRun as (() => void) | null)?.()
      await flushUntil(() => runtime.getRun(firstRun.id)?.status === 'completed')
      expect(payloads).toEqual(['first'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('stopAll cancels a running job and clears schedules', async () => {
    const runtime = createJobRuntime()
    let observedAbort = false
    let observedReason: unknown = null

    let markStarted: () => void = () => undefined
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    runtime.registerHandler('wait', async (_payload, context) => {
      markStarted()
      await new Promise<void>((resolve) => {
        if (context.signal.aborted) { resolve(); return }
        context.signal.addEventListener('abort', () => resolve(), { once: true })
      })
      observedAbort = context.signal.aborted
      observedReason = context.signal.reason
    })

    setSchedule(runtime, { audience: 'user' as const,
      id: 'job-stop-running',
      owner: 'platform',
      handlerId: 'wait',
      title: 'Stop running',
      trigger: { kind: 'interval', intervalMs: 1_000, anchor: 'lastStart' },
      payload: {}
    })

    const run = await runtime.enqueueManual('job-stop-running')
    await started
    runtime.stopAll()

    await vi.waitFor(() => {
      expect(runtime.getRun(run.id)).toMatchObject({
        status: 'cancelled',
        lastError: 'Stopped by runtime shutdown.'
      })
    })
    expect(observedAbort).toBe(true)
    expect(observedReason).toEqual({
      kind: 'shutdown',
      message: 'Stopped by runtime shutdown.'
    })

    await expect(runtime.enqueueManual('job-stop-running')).rejects.toThrow('Unknown job definition "job-stop-running".')
  })

  it('stopAll cancels a queued job that is still waiting on the concurrency lock', async () => {
    const runtime = createJobRuntime()
    let releaseFirstRun: (() => void) | null = null

    runtime.registerHandler('serial', async (payload) => {
      if (payload === 'first') {
        await new Promise<void>((resolve) => {
          releaseFirstRun = resolve
        })
      }
    })

    const definition = {
      id: 'job-stop-queued',
      owner: 'platform' as const,
      handlerId: 'serial',
      title: 'Stop queued',
      trigger: { kind: 'manual' as const },
      payload: 'first',
      concurrencyKey: 'lock-1'
    }

    await runtime.enqueueDefinition(definition)
    const secondRunPromise = runtime.enqueueDefinition({
      ...definition,
      id: 'job-stop-queued-second',
      payload: 'second'
    })

    const queuedRun = await vi.waitFor(() => {
      const run = runtime.listRuns({ definitionId: 'job-stop-queued-second' })[0]
      expect(run?.status).toBe('queued')
      return run
    })

    runtime.stopAll()

    const secondRun = await secondRunPromise
    expect(secondRun.id).toBe(queuedRun.id)
    await vi.waitFor(() => {
      expect(runtime.getRun(queuedRun.id)).toMatchObject({
        status: 'cancelled',
        lastError: 'Stopped by runtime shutdown.'
      })
    })

    ;(releaseFirstRun as (() => void) | null)?.()
  })

  it('stopAll prevents a queued dispatch from starting after shutdown even if the lock opens later', async () => {
    const runtime = createJobRuntime()
    let releaseFirstRun: (() => void) | null = null
    const payloads: string[] = []

    runtime.registerHandler('serial', async (payload) => {
      payloads.push(String(payload))
      if (payload === 'first') {
        await new Promise<void>((resolve) => {
          releaseFirstRun = resolve
        })
      }
    })

    const definition = {
      id: 'job-stop-prevent-late-start',
      owner: 'platform' as const,
      handlerId: 'serial',
      title: 'Stop late start',
      trigger: { kind: 'manual' as const },
      payload: 'first',
      concurrencyKey: 'lock-1'
    }

    await runtime.enqueueDefinition(definition)
    const secondRunPromise = runtime.enqueueDefinition({
      ...definition,
      id: 'job-stop-prevent-late-start-second',
      payload: 'second'
    })

    await vi.waitFor(() => {
      expect(runtime.listRuns({ definitionId: 'job-stop-prevent-late-start-second' })[0]?.status).toBe('queued')
    })

    runtime.stopAll()
    ;(releaseFirstRun as (() => void) | null)?.()

    const secondRun = await secondRunPromise
    await vi.waitFor(() => {
      expect(runtime.getRun(secondRun.id)?.status).toBe('cancelled')
    })
    expect(payloads).toEqual(['first'])
  })

  it('rejects enqueue when handler is not registered', async () => {
    const runtime = createJobRuntime()
    setSchedule(runtime, { audience: 'user' as const,
      id: 'job-missing',
      owner: 'platform',
      handlerId: 'missing',
      title: 'Missing',
      trigger: { kind: 'manual' },
      payload: {}
    })

    await expect(runtime.enqueueManual('job-missing')).rejects.toThrow('Unknown job handler "missing".')
  })

  it('lists filtered runs for platform-owned job integrations', async () => {
    const runtime = createJobRuntime()

    runtime.registerHandler('noop', async () => {})
    await runtime.enqueueDefinition({
      id: 'platform.agent.task.task-run-1',
      owner: 'platform',
      handlerId: 'noop',
      title: 'Agent task',
      trigger: { kind: 'manual' },
      payload: {
        taskId: 'task-1',
        runLogId: 'task-run-1',
        agentId: 'agent-1'
      }
    })
    await runtime.enqueueDefinition({
      id: 'product-job',
      owner: 'capability',
      capabilityId: 'sample-product',
      handlerId: 'noop',
      title: 'Product job',
      trigger: { kind: 'manual' },
      payload: {
        taskId: 'task-1',
        runLogId: 'task-run-2',
        agentId: 'agent-1'
      }
    })

    await vi.waitFor(() => {
      expect(runtime.listRuns({ owner: 'platform', payload: { taskId: 'task-1' } })).toHaveLength(1)
    })

    expect(runtime.listRuns({ owner: 'platform', payload: { taskId: 'task-1' } })[0]).toMatchObject({
      owner: 'platform',
      definitionId: 'platform.agent.task.task-run-1'
    })
  })

  it('lists filtered runs by cursor page for future Data API callers', async () => {
    const runtime = createJobRuntime()
    runtime.registerHandler('noop', async () => {})

    await runtime.enqueueDefinition({
      id: 'platform.agent.task.task-run-1',
      owner: 'platform',
      handlerId: 'noop',
      title: 'Agent task 1',
      trigger: { kind: 'manual' },
      payload: { taskId: 'task-1' }
    })
    await runtime.enqueueDefinition({
      id: 'platform.agent.task.task-run-2',
      owner: 'platform',
      handlerId: 'noop',
      title: 'Agent task 2',
      trigger: { kind: 'manual' },
      payload: { taskId: 'task-1' }
    })
    await runtime.enqueueDefinition({
      id: 'platform.agent.task.task-run-3',
      owner: 'platform',
      handlerId: 'noop',
      title: 'Agent task 3',
      trigger: { kind: 'manual' },
      payload: { taskId: 'task-1' }
    })

    const firstPage = runtime.listRunPage({
      owner: 'platform',
      definitionIdPrefix: 'platform.agent.task.',
      payload: { taskId: 'task-1' },
      limit: 2
    })
    const secondPage = runtime.listRunPage({
      owner: 'platform',
      definitionIdPrefix: 'platform.agent.task.',
      payload: { taskId: 'task-1' },
      cursor: firstPage.nextCursor,
      limit: 2
    })

    expect(firstPage.runs.map((run) => run.definitionId)).toEqual([
      'platform.agent.task.task-run-3',
      'platform.agent.task.task-run-2'
    ])
    expect(firstPage.nextCursor).toBeTruthy()
    expect(secondPage.runs.map((run) => run.definitionId)).toEqual(['platform.agent.task.task-run-1'])
    expect(secondPage.nextCursor).toBeNull()
  })

  it('can execute jobs through an injected sqlite-backed run store', async () => {
    const store = createJobRunSqliteStore(':memory:')
    const runtime = createJobRuntime({ store })

    runtime.registerHandler('noop', async (_payload, context) => {
      await context.progress({ current: 1, message: 'done' })
      await context.log({ level: 'info', message: 'done' })
    })
    const run = await runtime.enqueueDefinition({
      id: 'platform.agent.task.persisted',
      owner: 'platform',
      handlerId: 'noop',
      title: 'Persisted task',
      trigger: { kind: 'manual' },
      payload: { taskId: 'task-1' }
    })

    await vi.waitFor(() => {
      expect(runtime.getRun(run.id)?.status).toBe('completed')
    })

    const page = store.queryRunPage({
      owner: 'platform',
      statuses: ['completed'],
      payload: { taskId: 'task-1' },
      limit: 10
    })
    store.close()

    expect(page.runs).toHaveLength(1)
    expect(page.runs[0]).toMatchObject({
      id: run.id,
      progress: { current: 1, message: 'done' },
      logs: [{ level: 'info', message: 'done' }]
    })
  })
})

/**
 * **间隔排期只认一条口径**：下一次 = 上次完成 + 间隔（与设置页投影同一个公式）。
 *
 * 缺陷现场（2026-11-26）：`lastComplete` 在每次 `setSchedule` 都按「启动此刻 + 间隔」重挂，
 * 而投影说的是「上次完成 + 间隔」。重启比间隔更频繁的机器上，每次启动都把它往后推一个间隔，
 * 一小时一轮的采集永远轮不到——真表 12 轮 completed 之间一行数据都没写。
 *
 * 这条走**真的落盘再重开**（临时文件库），因为要证的正是「重启之后历史还在、并且被用上」。
 */
describe('jobRuntime lastComplete intervals across a restart', () => {
  it('catches up from the completion written before the restart instead of waiting a full interval', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'macro-jobs-restart-'))
    const file = join(directory, 'jobs.sqlite')
    vi.useFakeTimers()
    try {
      const definition = {
        audience: 'user' as const,
        id: 'job-hourly',
        owner: 'platform' as const,
        handlerId: 'hourly',
        title: 'Hourly collector',
        trigger: { kind: 'interval' as const, intervalMs: 3_600_000, anchor: 'lastComplete' as const },
        payload: {}
      }

      // 上一个进程：09:40 跑成一轮。
      vi.setSystemTime(new Date('2026-11-26T09:40:00.000Z'))
      const before = createJobRunSqliteStore(file)
      const seeded = before.createRun({
        definitionId: definition.id,
        handlerId: definition.handlerId,
        owner: 'platform',
        title: definition.title,
        trigger: definition.trigger,
        payload: {},
        maxAttempts: 1
      })
      before.markRunning(seeded.id)
      before.markCompleted(seeded.id)
      before.close()

      // 重启：10:00 打开同一个库、新建运行时。
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const store = createJobRunSqliteStore(file)
      const runtime = createJobRuntime({ store })
      const calls: string[] = []
      runtime.registerHandler('hourly', async () => {
        calls.push('tick')
      })

      setSchedule(runtime, definition)

      // 两处口径必须给出同一个时刻：投影 = 上次完成 09:40 + 1 小时。
      const [view] = projectJobSchedules(
        { listSchedules: () => runtime.listSchedules(), listRuns: (query) => runtime.listRuns(query) },
        { now: new Date('2026-11-26T10:00:00.000Z') }
      )
      expect(view?.nextRunAt).toBe('2026-11-26T10:40:00.000Z')

      await vi.advanceTimersByTimeAsync(39 * 60_000)
      expect(calls).toEqual([])

      await vi.advanceTimersByTimeAsync(60_000)
      await flushUntil(() => calls.length === 1)
      expect(calls).toEqual(['tick'])
      store.close()
    } finally {
      vi.useRealTimers()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
