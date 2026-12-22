import { installCapabilityCalendarPorts } from '../../application/calendarTestPorts'
installCapabilityCalendarPorts()
import { describe, expect, it, vi } from 'vitest'

import { jobTitleText, type JobDefinition, type JobHandler, type JobRunRecord } from '@platform/jobs'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetHallStreamLanguageForTests } from '@capabilities/event-watch'

import { beaOfficialReleaseJobPolicy, createBeaOfficialReleaseJobRuntime } from '@capabilities/event-watch'
import { defaultMacroCalendarProviderProfile } from '@capabilities/event-watch'

type Refresh = Parameters<typeof createBeaOfficialReleaseJobRuntime>[0]['refresh']['refresh']

/** What the runtime hands back for a queued definition; this test only ever reads `id`. */
function queuedRun(definition: JobDefinition): JobRunRecord {
  return {
    id: 'startup-run',
    definitionId: definition.id,
    handlerId: definition.handlerId,
    owner: definition.owner,
    capabilityId: definition.capabilityId,
    title: jobTitleText(definition.title),
    status: 'queued',
    trigger: definition.trigger,
    payload: definition.payload,
    concurrencyKey: definition.concurrencyKey,
    attempt: 1,
    maxAttempts: definition.retryPolicy?.maxAttempts ?? 1,
    createdAt: new Date(0).toISOString(),
    logs: []
  }
}

function harness(options: { enabled?: boolean; startupError?: Error; onLanded?: () => Promise<void> } = {}) {
  const handlers = new Map<string, JobHandler>()
  const registerHandler = vi.fn((id: string, handler: JobHandler) => { handlers.set(id, handler) })
  const setSchedule = vi.fn()
  const removeSchedule = vi.fn()
  const enqueueDefinition = vi.fn(async (definition: JobDefinition) => {
    if (options.startupError) throw options.startupError
    return queuedRun(definition)
  })
  const refresh = vi.fn<Refresh>(async () => ({ state: 'unchanged' as const }))
  const runtime = createBeaOfficialReleaseJobRuntime({
    jobRuntime: { registerHandler, setSchedule, removeSchedule, enqueueDefinition },
    profiles: { list: vi.fn(async () => [{ ...defaultMacroCalendarProviderProfile('macro-calendar-bea'), enabled: options.enabled ?? true }]) },
    refresh: { refresh },
    ...(options.onLanded === undefined ? {} : { onLanded: options.onLanded })
  })
  return { runtime, handlers, registerHandler, setSchedule, removeSchedule, enqueueDefinition, refresh }
}

describe('BEA official-release job runtime', () => {
  it('registers one product-owned interval and startup definition when enabled', async () => {
    const fixture = harness()
    await fixture.runtime.initialize()
    expect(fixture.registerHandler).toHaveBeenCalledWith(beaOfficialReleaseJobPolicy.handlerId, expect.any(Function))
    expect(fixture.setSchedule).toHaveBeenCalledWith(expect.objectContaining({
      id: beaOfficialReleaseJobPolicy.definitionId,
      owner: 'capability',
      capabilityId: 'event-watch',
      handlerId: beaOfficialReleaseJobPolicy.handlerId,
      trigger: { kind: 'interval', intervalMs: beaOfficialReleaseJobPolicy.schedulerIntervalMs, anchor: 'lastComplete' }
    }))
    expect(fixture.enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
      id: beaOfficialReleaseJobPolicy.definitionId,
      trigger: { kind: 'startup' }
    }))
  })

  it('contains startup enqueue failures without exposing dependency details', async () => {
    const fixture = harness({ startupError: new Error('https://secret.invalid/?token=raw') })
    await expect(fixture.runtime.initialize()).resolves.toBeUndefined()
    expect(fixture.setSchedule).toHaveBeenCalledOnce()
  })

  it('contains profile failures and does not enqueue a duplicate startup run', async () => {
    const fixture = harness()
    await fixture.runtime.initialize()
    await fixture.runtime.initialize()
    expect(fixture.enqueueDefinition).toHaveBeenCalledOnce()

    const profiles = { list: vi.fn(async () => { throw new Error('profile /private/path') }) }
    const runtime = createBeaOfficialReleaseJobRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn(), enqueueDefinition: vi.fn() },
      profiles,
      refresh: { refresh: vi.fn() }
    })
    await expect(runtime.initialize()).resolves.toBeUndefined()
  })

  it('disposal aborts and waits for an active handler before resolving', async () => {
    const fixture = harness()
    await fixture.runtime.initialize()
    const handler = fixture.handlers.get(beaOfficialReleaseJobPolicy.handlerId)!
    let release!: () => void
    const pending = new Promise<void>((resolve) => { release = resolve })
    fixture.refresh.mockImplementation(async (_input, signal) => {
      await Promise.race([pending, new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true }))])
      return { state: 'unchanged' as const }
    })
    const controller = new AbortController()
    const running = handler({}, { jobRunId: 'run-1', signal: controller.signal, log: async () => undefined, progress: async () => undefined })
    await vi.waitFor(() => expect(fixture.refresh).toHaveBeenCalledOnce())
    let disposed = false
    const disposing = fixture.runtime.dispose().then(() => { disposed = true })
    await disposing
    expect(disposed).toBe(true)
    expect(fixture.removeSchedule).toHaveBeenCalledWith(beaOfficialReleaseJobPolicy.definitionId)
    release()
    await running
  })

  it('runs the landed step only when this poll actually brought something new', async () => {
    const landed = vi.fn(async () => undefined)
    const fixture = harness({ onLanded: landed })
    await fixture.runtime.initialize()
    const handler = fixture.handlers.get(beaOfficialReleaseJobPolicy.handlerId)!
    const context = { jobRunId: 'run-1', signal: new AbortController().signal, log: async () => undefined, progress: async () => undefined }
    // `unchanged`：这一轮没有新东西，落地后的回刷不跑（否则每 15 分钟白花一次请求）。
    await handler({}, context)
    expect(landed).not.toHaveBeenCalled()
    // `updated`：发布落地，同笔触发回刷。
    fixture.refresh.mockImplementation(async () => ({ state: 'updated' as const }))
    await handler({}, context)
    expect(landed).toHaveBeenCalledOnce()
  })

  it('does not let a failed landed step turn a successful collection into a failure', async () => {
    const fixture = harness({ onLanded: async () => { throw new Error('fred down') } })
    await fixture.runtime.initialize()
    const handler = fixture.handlers.get(beaOfficialReleaseJobPolicy.handlerId)!
    fixture.refresh.mockImplementation(async () => ({ state: 'updated' as const }))
    await expect(handler({}, { jobRunId: 'run-2', signal: new AbortController().signal, log: async () => undefined, progress: async () => undefined }))
      .resolves.toBeUndefined()
  })
})

describe('zsh 流水：BEA 官方发布每轮一行', () => {
  it('成功与不可用各写一行，不静默', async () => {
    resetHallStreamForTests()
    resetHallStreamLanguageForTests()
    const fixture = harness()
    await fixture.runtime.initialize()
    const handler = fixture.handlers.get(beaOfficialReleaseJobPolicy.handlerId)!
    await handler({}, { jobRunId: 'bea-stream-1', signal: new AbortController().signal, log: async () => undefined, progress: async () => undefined })

    expect(readHallLines().map((line) => line.text)).toEqual(['丑牛 · 定时采集 · BEA 官方发布 · 完成'])
    expect(readHallLines()[0]?.routine).toBe(true)

    fixture.refresh.mockResolvedValueOnce({ state: 'unavailable' })
    await expect(handler({}, { jobRunId: 'bea-stream-2', signal: new AbortController().signal, log: async () => undefined, progress: async () => undefined })).rejects.toThrow()
    const failed = readHallLines()[1]!
    expect(failed.text).toBe('丑牛 · 定时采集 · BEA 官方发布 · 失败 · 数据源没有返回内容')
    expect(failed.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
  })
})
