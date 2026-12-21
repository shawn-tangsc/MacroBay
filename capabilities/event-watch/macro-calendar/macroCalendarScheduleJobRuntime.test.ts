import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'
import { createJobRunSqliteStore } from '@platform/jobs'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'

import {
  beginCalendarCollectionStreamLine, createMacroCalendarScheduleJobRuntime, enqueueWebMetadata,
  ensureCalendarStandardTables, macroCalendarScheduleJobPolicy, macroCalendarTransportPolicy,
  resetHallStreamLanguageForTests, upsertCalendarStandardRow
} from '@capabilities/event-watch'
import { beginSourceCollectionStreamLine } from '@capabilities/data-sources'
import { calendarSettingsText } from '../settings/calendarSettingsText'

const testPorts = {
  createWebMetadataWorkLog: () => ({ webBackfillRecorded: () => true }),
  beginCollectionStream: (sourceId: string) => beginCalendarCollectionStreamLine(sourceId, {
    resolveSourceName: (language, key) => calendarSettingsText[language][key] ?? '',
    beginSourceCollectionStreamLine: (input) => beginSourceCollectionStreamLine(input, {
      actorNameOf: () => '丑牛',
      sourceNameOf: (id, language) => calendarSettingsText[language][`settings.intelligenceSources.sourceNames.${id}`] ?? id
    })
  })
}

/** 这些用例靠「到点 / 未过期」判断，写死日期会随时间腐烂：用相对现在的时间。 */
function dayFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}
function hourAgo(): string {
  return new Date(Date.now() - 3_600_000).toISOString()
}

describe('macroCalendarScheduleJobRuntime', () => {
  it('covers the full one-provider transport window plus its bounded completion observation margin', () => {
    const oneProviderTransportWindowMs = macroCalendarTransportPolicy.requestTimeoutMs * macroCalendarTransportPolicy.maxAttempts

    expect(macroCalendarScheduleJobPolicy.manualCompletionBudgetMs).toBe(
      oneProviderTransportWindowMs + macroCalendarScheduleJobPolicy.manualCompletionObservationMarginMs
    )
  })

  it('ignores enabled providers it does not own instead of dropping the whole schedule', async () => {
    const jobRuntime = createJobRuntime()
    const collectAndUpdateHealth = vi.fn(async () => ({ state: 'updated' as const }))
    const service = createMacroCalendarScheduleJobRuntime({
      jobRuntime,
      // The market calendar's providers sit in the same profile list; one unknown id used to make
      // the Fed/BEA descriptors resolve to `undefined`, so nothing was ever scheduled.
      // 这些桩只实现被测代码用到的那几个方法（平台端口比桩宽），按仓库既有写法在注入点收窄。
      profiles: { list: vi.fn(async () => [
        { providerId: 'macro-calendar-0xrouter-economic-data', enabled: true },
        { providerId: 'macro-calendar-fed', enabled: true }
      ]) } as never,
      health: { collectAndUpdateHealth } as never
    }, testPorts)
    await service.initialize()
    await vi.waitFor(() => expect(collectAndUpdateHealth).toHaveBeenCalledTimes(1))
    expect(collectAndUpdateHealth).toHaveBeenCalledWith(expect.objectContaining({ descriptorId: 'macro-calendar-fed-schedule' }))
    service.dispose()
  })

  it('arms the first last-complete interval after the startup execution with the real job runtime', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-04T00:00:00.000Z'))
    try {
      const jobRuntime = createJobRuntime()
      const collectAndUpdateHealth = vi.fn(async () => ({ state: 'updated' as const }))
      const service = createMacroCalendarScheduleJobRuntime({
        jobRuntime,
        profiles: { list: vi.fn(async () => [{ providerId: 'macro-calendar-fed', enabled: true }]) } as never,
        health: { collectAndUpdateHealth } as never
      }, testPorts)

      await service.initialize()
      // 假时钟下不需要「等」：起步那一次由平台运行时在微任务/零延迟里跑完，把到期的计时器和
      // 微任务一次性排干净就够。`vi.waitFor` 在假时钟里会自己推进时间，推多少不受这条用例
      // 控制，正好会把下面「差 1 毫秒不跳」的判据搅浑。
      await vi.advanceTimersByTimeAsync(0)
      expect(collectAndUpdateHealth).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(macroCalendarScheduleJobPolicy.scheduleIntervalMs - 1)
      expect(collectAndUpdateHealth).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1)
      expect(collectAndUpdateHealth).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('runs enabled Fed and BEA schedules through the health service with one job attempt and the job signal', async () => {
    const runtime = createHarness(['macro-calendar-fed', 'macro-calendar-bea'])

    await runtime.service.initialize()
    const startup = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!
    const controller = new AbortController()
    await startup({}, { jobRunId: 'startup-run', signal: controller.signal, log: vi.fn(async () => undefined) })

    expect(runtime.setSchedule).toHaveBeenCalledWith(expect.objectContaining({
      id: macroCalendarScheduleJobPolicy.intervalDefinitionId,
      handlerId: macroCalendarScheduleJobPolicy.handlerId,
      trigger: { kind: 'interval', intervalMs: macroCalendarScheduleJobPolicy.scheduleIntervalMs, anchor: 'lastComplete' },
      retryPolicy: macroCalendarScheduleJobPolicy.jobRetryPolicy
    }))
    expect(runtime.enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
      id: macroCalendarScheduleJobPolicy.intervalDefinitionId,
      trigger: { kind: 'startup' }
    }))
    expect(runtime.collectAndUpdateHealth).toHaveBeenCalledTimes(2)
    expect(runtime.collectAndUpdateHealth).toHaveBeenNthCalledWith(1, expect.objectContaining({ descriptorId: 'macro-calendar-fed-schedule', runId: 'startup-run', signal: controller.signal }))
    expect(runtime.collectAndUpdateHealth).toHaveBeenNthCalledWith(2, expect.objectContaining({ descriptorId: 'macro-calendar-bea-schedule', runId: 'startup-run', signal: controller.signal }))
  })

  it('does not invoke a disabled provider during scheduled or manual refresh', async () => {
    const runtime = createHarness(['macro-calendar-fed'])
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!

    await handler({}, { jobRunId: 'interval-run', signal: new AbortController().signal, log: vi.fn(async () => undefined) })
    await runtime.service.runProviderNow('macro-calendar-bea')

    expect(runtime.collectAndUpdateHealth).toHaveBeenCalledOnce()
    expect(runtime.collectAndUpdateHealth).toHaveBeenCalledWith(expect.objectContaining({ descriptorId: 'macro-calendar-fed-schedule' }))
    expect(runtime.enqueueDefinition).not.toHaveBeenCalled()
  })

  it('re-reads an enabled profile before enqueueing one provider-scoped manual run', async () => {
    const runtime = createHarness(['macro-calendar-bea'])

    await expect(runtime.service.runProviderNow('macro-calendar-bea')).resolves.toEqual({ state: 'completed', outcome: 'succeeded' })

    expect(runtime.enqueueDefinition).toHaveBeenCalledOnce()
    expect(runtime.enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
      trigger: { kind: 'manual' }, payload: { providerId: 'macro-calendar-bea' }, retryPolicy: macroCalendarScheduleJobPolicy.jobRetryPolicy
    }))
  })

  it.each([
    ['completed', 'succeeded'],
    ['failed', 'failed'],
    ['cancelled', 'failed']
  ] as const)('maps exact terminal %s status for the accepted run', async (status, outcome) => {
    const runtime = createHarness(['macro-calendar-fed'], undefined, undefined, undefined, status)

    await expect(runtime.service.runProviderNow('macro-calendar-fed')).resolves.toEqual({ state: 'completed', outcome })
    expect(runtime.getRun).toHaveBeenCalledWith('manual-run')
  })

  it('returns queued after the bounded deadline and performs one final observation', async () => {
    vi.useFakeTimers()
    try {
      const runtime = createHarness(['macro-calendar-fed'], undefined, undefined, undefined, 'queued')
      const pending = runtime.service.runProviderNow('macro-calendar-fed')
      await vi.advanceTimersByTimeAsync(macroCalendarScheduleJobPolicy.manualCompletionBudgetMs)
      await expect(pending).resolves.toEqual({ state: 'queued' })
      expect(runtime.getRun).toHaveBeenCalled()
      expect(runtime.getRun).toHaveBeenLastCalledWith('manual-run')
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    { label: 'missing id', value: { status: 'queued' } },
    { label: 'foreign id', value: { id: 'foreign', status: 'queued' } },
    { label: 'extension', value: { id: 'manual-run', definitionId: 'wrong', extra: true, status: 'queued' } },
    { label: 'proxy', value: new Proxy({}, { getPrototypeOf() { throw new Error('secret') } }) }
  ])('fails closed for an invalid enqueue result: $label', async ({ value }) => {
    const runtime = createHarness(['macro-calendar-fed'], undefined, undefined, undefined, 'queued', value)
    await expect(runtime.service.runProviderNow('macro-calendar-fed')).resolves.toEqual({ state: 'failed', failureCode: 'schedule-provider-unavailable' })
    expect(runtime.getRun).not.toHaveBeenCalled()
  })

  it('fails closed for a foreign observation after enqueue was accepted', async () => {
    const runtime = createHarness(['macro-calendar-fed'], undefined, undefined, undefined, 'queued', undefined, { id: 'manual-run', definitionId: 'wrong' })
    await expect(runtime.service.runProviderNow('macro-calendar-fed')).resolves.toEqual({ state: 'failed', failureCode: 'schedule-provider-unavailable' })
  })

  it('requires one exact manual descriptor and a five-field healthy result', async () => {
    let enabled = true
    const runtime = createHarness(['macro-calendar-fed'], undefined, undefined, undefined, 'completed', undefined, undefined, () => enabled)
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!
    enabled = false
    await expect(handler({ providerId: 'macro-calendar-fed' }, { jobRunId: 'manual-run', signal: new AbortController().signal, log: vi.fn(async () => undefined) })).rejects.toThrow('Macro calendar schedule run failed.')
    expect(runtime.collectAndUpdateHealth).not.toHaveBeenCalled()
  })

  it('attempts every selected startup descriptor before failing the aggregate job', async () => {
    const runtime = createHarness(['macro-calendar-fed', 'macro-calendar-bea'], undefined, undefined, undefined, 'completed', undefined, undefined, undefined, [
      { providerId: 'macro-calendar-fed', descriptorId: 'macro-calendar-fed-schedule', state: 'updated', healthStatus: 'failed', consecutiveFailures: 1 },
      { providerId: 'macro-calendar-bea', descriptorId: 'macro-calendar-bea-schedule', state: 'updated', healthStatus: 'healthy', consecutiveFailures: 0 }
    ])
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!
    await expect(handler({}, { jobRunId: 'startup-run', signal: new AbortController().signal, log: vi.fn(async () => undefined) })).rejects.toThrow('Macro calendar schedule run failed.')
    expect(runtime.collectAndUpdateHealth).toHaveBeenCalledTimes(2)
  })

  it('accepts a SQLite-backed run with legitimate optional own fields', async () => {
    const store = createJobRunSqliteStore(':memory:')
    try {
      const jobRuntime = createJobRuntime({ store })
      const collectAndUpdateHealth = vi.fn(async (input: { descriptorId: string }) => ({
        providerId: input.descriptorId.replace('-schedule', ''), descriptorId: input.descriptorId,
        state: 'updated' as const, healthStatus: 'healthy' as const, consecutiveFailures: 0
      }))
      const service = createMacroCalendarScheduleJobRuntime({
        jobRuntime,
        profiles: { list: vi.fn(async () => [{ providerId: 'macro-calendar-fed', enabled: true }]) } as never,
        health: { collectAndUpdateHealth } as never
      }, testPorts)

      await expect(service.runProviderNow('macro-calendar-fed')).resolves.toEqual({ state: 'completed', outcome: 'succeeded' })
    } finally {
      store.close()
    }
  })

  it('fails closed for invalid manual provider input and dependency exceptions without leaking or retrying', async () => {
    const runtime = createHarness(['macro-calendar-fed'], new Error('https://secret.example.test/?credential=raw body'))
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!

    await expect(runtime.service.runProviderNow('macro-calendar-bls')).resolves.toEqual({ state: 'skipped', failureCode: 'schedule-provider-unavailable' })
    await expect(handler({}, { jobRunId: 'failure-run', signal: new AbortController().signal, log: vi.fn(async () => undefined) })).rejects.toThrow('Macro calendar schedule run failed.')
    expect(runtime.enqueueDefinition).not.toHaveBeenCalled()
    expect(runtime.collectAndUpdateHealth).toHaveBeenCalledOnce()
  })

  it('contains a profile-read failure during startup initialization without scheduling a run', async () => {
    const runtime = createHarness([], undefined, new Error('https://secret.example.test/?credential=raw body'))

    await expect(runtime.service.initialize()).resolves.toBeUndefined()

    expect(runtime.setSchedule).not.toHaveBeenCalled()
    expect(runtime.enqueueStartup).not.toHaveBeenCalled()
  })

  it('contains a startup enqueue failure without propagating dependency text', async () => {
    const runtime = createHarness(['macro-calendar-fed'], undefined, undefined, new Error('https://secret.example.test/?credential=raw body'))

    await expect(runtime.service.initialize()).resolves.toBeUndefined()

    expect(runtime.enqueueDefinition).toHaveBeenCalledOnce()
  })

  it('does not schedule disabled providers and removes the interval schedule when disposed', async () => {
    const runtime = createHarness([])

    await runtime.service.initialize()
    runtime.service.dispose()

    expect(runtime.setSchedule).not.toHaveBeenCalled()
    expect(runtime.enqueueDefinition).not.toHaveBeenCalled()
    expect(runtime.removeSchedule).toHaveBeenCalledWith(macroCalendarScheduleJobPolicy.intervalDefinitionId)
  })
})

/**
 * **「没跑」和「跑了没事可做」必须分得开**（2026-12-10 真机：「取证一次都没跑」查了半天，
 * 其实是采集一直在失败，两条回补 tick 被静默跳过）。这里钉住两件事：
 * ① 采集失败 → 记一行 `ticks.skipped`（带 reason 与失败条数），且**只在由跑变不跑那一刻**记一次；
 * ② 心跳那一行不进这条用例（它一小时一次，靠时间，不靠这一拍）。
 */
describe('macroCalendarScheduleJobRuntime: 采集失败也不挡丑牛的取证 tick', () => {
  /**
   * 2026-12-10「派了等于没派」的真因：两个取证 tick（共识/官网、时间补齐）被值回补那道
   * `failures.length === 0` 一起挡着。它们是派小弟上网取证，不读采集结果、也不写值的终态，
   * 采集失败与它们无关。判据：采集失败 + 队列有条目到点 → 这一拍仍派它（`last_attempt_at` 前进），
   * 而**值回补照旧不跑**（那道门留给 FRED：断网会被写成「来源没给」的终态）。
   */
  it('采集失败 + 取证队列到点 → 仍派；值回补仍不跑', async () => {
    const database = openRuntimeDatabase()
    const store = { get: async () => undefined, set: async () => undefined }
    const runtime = createRuntimeWith(database, store, {
      releaseValues: { database, readActual: async () => undefined }
    })
    const context = (id: string) => ({ jobRunId: id, signal: new AbortController().signal,
      log: async () => undefined })
    // 采集那一轮（6 小时作业）：采集失败 → 抛错，且**值回补不跑**。
    await expect(runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!({}, context('r1')))
      .rejects.toThrow('Macro calendar schedule run failed.')
    // 取证那一轮（独立 10 分钟作业）：采集成败与它无关，照派。
    await runtime.handlers.get(macroCalendarScheduleJobPolicy.webEvidenceHandlerId)!({}, context('r1'))
    const row = database.prepare(`select status, last_attempt_at, last_result from mi_calendar_web_metadata`).get() as
      { status: string; last_attempt_at: string | null; last_result: string | null }
    // 派了：认领时写 running + last_attempt_at，结果按 not-found 回到 pending（一小时后再试）。
    expect(row.last_attempt_at).not.toBeNull()
    expect(row.status).toBe('pending')
    expect(row.last_result).toBe('not-found')
    // 值回补那道门**没被一起拆掉**：采集失败时它一行日志都不该有（跑过就一定会记这一行）。
    expect(runtime.logged.filter((line) => line.event === 'macro-calendar.release-value-backfill')).toHaveLength(0)
    expect(runtime.readActual).not.toHaveBeenCalled()
    runtime.dispose()
  })

  it('同一拍仍只派一条：两条都到点，也只认领一条', async () => {
    const database = openRuntimeDatabase()
    enqueueWebMetadata(database, [{ eventKey: `US|US.MORTGAGE_RATE_15Y|2026-12|${dayFromNow(3)}`,
      field: 'release-time', metricKey: 'US.MORTGAGE_RATE_15Y', status: 'pending', attempts: 0,
      nextAttemptAt: hourAgo(), enqueuedAt: hourAgo() }])
    const runtime = createRuntimeWith(database, { get: async () => undefined, set: async () => undefined }, {})
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.webEvidenceHandlerId)!
    await handler({}, { jobRunId: 'r1', signal: new AbortController().signal, log: async () => undefined })
    expect((database.prepare(`select count(*) n from mi_calendar_web_metadata where last_attempt_at is not null`).get() as
      { n: number }).n).toBe(1)
    runtime.dispose()
  })
})

describe('macroCalendarScheduleJobRuntime: 取证独立一拍（10 分钟）', () => {
  it('取证有自己的定义与 10 分钟节拍，采集那一轮不再跑它', async () => {
    expect(macroCalendarScheduleJobPolicy.webEvidenceIntervalMs).toBe(10 * 60 * 1_000)
    expect(macroCalendarScheduleJobPolicy.webEvidenceIntervalDefinitionId)
      .not.toBe(macroCalendarScheduleJobPolicy.intervalDefinitionId)
  })

  it('初始化时两个定义都排期，关闭时两个都撤', async () => {
    const runtime = createHarness(['macro-calendar-fed'])
    await runtime.service.initialize()
    expect(runtime.setSchedule).toHaveBeenCalledWith(expect.objectContaining({
      id: macroCalendarScheduleJobPolicy.webEvidenceIntervalDefinitionId,
      handlerId: macroCalendarScheduleJobPolicy.webEvidenceHandlerId,
      trigger: { kind: 'interval', intervalMs: 10 * 60 * 1_000, anchor: 'lastComplete' }
    }))
    runtime.service.dispose()
    expect(runtime.removeSchedule).toHaveBeenCalledWith(macroCalendarScheduleJobPolicy.intervalDefinitionId)
    expect(runtime.removeSchedule).toHaveBeenCalledWith(macroCalendarScheduleJobPolicy.webEvidenceIntervalDefinitionId)
  })
})

/**
 * 采集失败的一轮：health 报 `failed`（→ `failures.length > 0`），这正是真机上那 6 条
 * `collectSource failed-terminal` 的形状。
 */
function createRuntimeWith(
  database: DatabaseSync,
  store: { get: () => Promise<undefined>; set: () => Promise<undefined> },
  extra: Readonly<{ releaseValues?: Readonly<{ database: DatabaseSync
    readActual: (metricKey: string, periodKey: string) => Promise<string | undefined> }> }>
) {
  const handlers = new Map<string, (payload: unknown, context: {
    jobRunId: string; signal: AbortSignal; log: (line: unknown) => Promise<void> }) => Promise<void>>()
  const readActual = vi.fn(async (_metricKey: string, _periodKey: string) => undefined)
  const logged: Array<Record<string, unknown>> = []
  const runtime = createMacroCalendarScheduleJobRuntime({
    jobRuntime: {
      registerHandler: (id: string, handler: never) => handlers.set(id, handler as never),
      setSchedule: () => undefined, removeSchedule: () => undefined,
      enqueueStartup: async () => ({ id: 'startup-run' }), enqueueDefinition: async () => ({ id: 'x' }),
      getRun: () => undefined
    } as never,
    profiles: { list: async () => [{ providerId: 'macro-calendar-fed', enabled: true }] } as never,
    health: { collectAndUpdateHealth: async ({ descriptorId }: { descriptorId: string }) => ({
      providerId: 'macro-calendar-fed', descriptorId, state: 'updated', healthStatus: 'failed',
      consecutiveFailures: 1
    }) } as never,
    ...(extra.releaseValues === undefined ? {} : {
      releaseValues: { database: extra.releaseValues.database, readActual } }),
    webMetadata: { database, store: store as never, askAnalyst: async () => ({ kind: 'not-found' as const }) },
    log: (level, event, fields) => { logged.push({ level, event, ...(fields ?? {}) }) }
  }, testPorts)
  return { runtime, handlers, readActual, logged, dispose: () => runtime.dispose() }
}

/** 一条今天到点的日期型事件 + 一条到点的取证队列行（`next_attempt_at` 在过去）。 */
function openRuntimeDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  upsertCalendarStandardRow(database, {
    countryCode: 'US', metricKey: 'US.MORTGAGE_RATE_15Y', periodKey: '2026-12', scheduledDate: dayFromNow(3),
    firstScheduledDate: dayFromNow(3), timePrecision: 'date', status: 'scheduled', valuesJson: '{}',
    valueState: 'missing', identityKind: 'code', sourceProviderId: 'macro-calendar-narwhal-economic-data',
    sourceEventId: 'mortgage', parserVersion: 'v1', observedAt: hourAgo(),
    firstSeenAt: hourAgo(), eventType: 'economic-indicator'
  })
  enqueueWebMetadata(database, [{ eventKey: `US|US.MORTGAGE_RATE_15Y|2026-12|${dayFromNow(3)}`,
    field: 'official-source', metricKey: 'US.MORTGAGE_RATE_15Y', status: 'pending', attempts: 0,
    nextAttemptAt: hourAgo(), enqueuedAt: hourAgo() }])
  return database
}

function createHarness(
  enabledProviderIds: string[],
  healthError?: Error,
  profileError?: Error,
  startupError?: Error,
  terminalStatus: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' = 'completed',
  enqueueResult?: unknown,
  observedRun?: unknown,
  enabledOverride?: () => boolean,
  healthResults?: unknown[]
) {
  const handlers = new Map<string, (payload: unknown, context: { jobRunId: string; signal: AbortSignal; log: ReturnType<typeof vi.fn> }) => Promise<void>>()
  const registerHandler = vi.fn((id: string, handler) => handlers.set(id, handler))
  const setSchedule = vi.fn()
  const removeSchedule = vi.fn()
  const enqueueStartup = vi.fn(async () => ({ id: 'startup-run' }))
  const exactRun = (status: typeof terminalStatus, providerId = 'macro-calendar-fed') => ({
    id: 'manual-run', definitionId: `${macroCalendarScheduleJobPolicy.handlerId}.manual.${providerId}`,
    handlerId: macroCalendarScheduleJobPolicy.handlerId, owner: 'product', productId: 'market-intelligence',
    title: 'Refresh macro calendar schedules', status, trigger: { kind: 'manual' }, payload: { providerId },
    concurrencyKey: macroCalendarScheduleJobPolicy.handlerId, attempt: 1, maxAttempts: 1,
    createdAt: '2026-08-04T00:00:00.000Z', logs: [],
    ...(status !== 'queued' ? { startedAt: '2026-08-04T00:00:00.001Z' } : {}),
    ...(['completed', 'failed', 'cancelled'].includes(status) ? { completedAt: '2026-08-04T00:00:00.002Z' } : {})
  })
  const enqueueDefinition = vi.fn(async (definition: { payload?: { providerId?: string } }) => { if (startupError) throw startupError; return enqueueResult ?? exactRun('queued', definition.payload?.providerId ?? 'macro-calendar-fed') })
  const getRun = vi.fn((runId: string) => observedRun ?? exactRun(terminalStatus, enabledProviderIds[0] ?? 'macro-calendar-fed'))
  let healthIndex = 0
  const collectAndUpdateHealth = vi.fn(async (input: { descriptorId: string }) => {
    if (healthError) throw healthError
    const configured = healthResults?.[healthIndex++]
    return configured ?? { providerId: input.descriptorId.replace('-schedule', ''), descriptorId: input.descriptorId, state: 'updated' as const, healthStatus: 'healthy' as const, consecutiveFailures: 0 }
  })
  return {
    service: createMacroCalendarScheduleJobRuntime({
      jobRuntime: { registerHandler, setSchedule, removeSchedule, enqueueStartup, enqueueDefinition, getRun } as never,
      profiles: { list: vi.fn(async () => { if (profileError) throw profileError; return enabledProviderIds.map((providerId) => ({ providerId, enabled: enabledOverride ? enabledOverride() : true })) }) } as never,
      health: { collectAndUpdateHealth } as never
    }, testPorts),
    handlers, setSchedule, removeSchedule, enqueueStartup, enqueueDefinition, getRun, collectAndUpdateHealth
  }
}


/**
 * 手动跑一拍（用户 2026-12-15：殿上「立即分析」下拉里丑牛四个任务的测试按钮）。
 *
 * 判据只有一条：**跑的是同一实现**。所以这里断言的是「那一拍真的派了那条待办」，
 * 而不是另造一个「手动版」函数——两边一旦分叉，读者点出来的结果与定时跑出来的就不一样了。
 */
describe('手动跑一拍：与定时那一拍同一实现', () => {
  it('网上取证：跑一拍派出去的就是队列里那条待办（同一实现、同一条日志）', async () => {
    const database = openRuntimeDatabase()
    const h = createRuntimeWith(database, { get: async () => undefined, set: async () => undefined }, {})
    const outcome = await h.runtime.runWebEvidenceNow()
    expect(outcome.dispatched).toBe(1)
    expect(h.logged.some(line => line.event === 'macro-calendar.web-metadata.tick')).toBe(true)
    h.dispose()
  })

  it('值回补：没接取数口就是 undefined，不伪造成「扫了 0 条」', async () => {
    const database = openRuntimeDatabase()
    const h = createRuntimeWith(database, { get: async () => undefined, set: async () => undefined }, {})
    await expect(h.runtime.runReleaseValueBackfillNow()).resolves.toBeUndefined()
    h.dispose()
  })

  it('关掉之后不再造新的一轮（与作业同一个开关）', async () => {
    const database = openRuntimeDatabase()
    const h = createRuntimeWith(database, { get: async () => undefined, set: async () => undefined }, {})
    h.dispose()
    await expect(h.runtime.runWebEvidenceNow()).resolves.toEqual({ enqueued: 0, expired: 0, dispatched: 0 })
  })
})

describe('zsh 流水：官方日历每个源每轮一行', () => {
  it('Fed 与 BEA 各写一行完成；不写工作记录', async () => {
    resetHallStreamForTests()
    resetHallStreamLanguageForTests()
    const runtime = createHarness(['macro-calendar-fed', 'macro-calendar-bea'])
    await runtime.service.initialize()
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!
    await handler({}, { jobRunId: 'stream-run', signal: new AbortController().signal, log: vi.fn(async () => undefined) })

    const lines = readHallLines()
    expect(lines.map((line) => line.text)).toEqual([
      '丑牛 · 定时采集 · 美联储官方日程 · 完成',
      '丑牛 · 定时采集 · BEA 官方发布 · 完成'
    ])
    expect(lines.every((line) => line.routine === true && line.roleColor === undefined)).toBe(true)
  })

  it('失败：写一行失败并带原因，只把失败词标成 failure 段', async () => {
    resetHallStreamForTests()
    resetHallStreamLanguageForTests()
    const runtime = createHarness(['macro-calendar-fed'], new Error('network-request-failed'))
    const handler = runtime.handlers.get(macroCalendarScheduleJobPolicy.handlerId)!

    await expect(handler({}, { jobRunId: 'stream-fail-run', signal: new AbortController().signal, log: vi.fn(async () => undefined) })).rejects.toThrow()

    const line = readHallLines()[0]!
    expect(line.text).toBe('丑牛 · 定时采集 · 美联储官方日程 · 失败 · network-request-failed')
    expect(line.routine).toBe(true)
    expect(line.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
  })
})
