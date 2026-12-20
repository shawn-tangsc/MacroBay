import { installCapabilityCalendarPorts } from '../../application/calendarTestPorts'
installCapabilityCalendarPorts()
import { describe, expect, it, vi } from 'vitest'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetHallStreamLanguageForTests } from '@capabilities/event-watch'

import { narwhalCalendarSweepPolicy, narwhalCalendarTickPolicy } from '@capabilities/event-watch'
import { createNarwhalCalendarScheduler } from '@capabilities/event-watch'

const runtime = { run: vi.fn(async () => ({ collector: { state: 'completed', pages: 1, releases: 0 }, firstPublishedCaptured: 0 })) } as never

const schedulerFor = (options: Readonly<{ hasCredential?: boolean; readerEnabled?: () => boolean | undefined }> = {}) => {
  const jobRuntime = { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn(), enqueueDefinition: vi.fn(), listRuns: vi.fn(() => []) }
  const scheduler = createNarwhalCalendarScheduler({
    readSourceGate: async () => ({ visibility: 'visible', enabled: true }),
    jobRuntime, runtime, now: () => Date.parse('2026-11-13T00:00:00Z'),
    hasCredential: () => options.hasCredential ?? true,
    ...(options.readerEnabled === undefined ? {} : { readerEnabled: options.readerEnabled })
  })
  return { scheduler, jobRuntime }
}

describe('narwhal calendar scheduler', () => {
  it('registers both definitions while the reader switch is still locked (pending)', () => {
    const { scheduler, jobRuntime } = schedulerFor()
    scheduler.initialize()
    const ids = jobRuntime.setSchedule.mock.calls.map(call => (call[0] as { id: string }).id)
    expect(ids).toEqual([narwhalCalendarTickPolicy.definitionId, narwhalCalendarSweepPolicy.definitionId])
    expect(jobRuntime.removeSchedule).not.toHaveBeenCalled()
    // 作业身份来自源自己：payload.sourceId 必须是新 id。
    expect((jobRuntime.setSchedule.mock.calls[0]![0] as { payload: { sourceId: string } }).payload.sourceId).toBe('macro-calendar-narwhal-economic-data')
  })

  it('registers nothing without a credential — no key, no requests, no job', () => {
    const { scheduler, jobRuntime } = schedulerFor({ hasCredential: false })
    scheduler.initialize()
    expect(jobRuntime.setSchedule).not.toHaveBeenCalled()
    expect(jobRuntime.removeSchedule.mock.calls.map(call => call[0])).toEqual([narwhalCalendarTickPolicy.definitionId, narwhalCalendarSweepPolicy.definitionId])
  })

  it('does not look at the reader profile while it is still locked', () => {
    // 锁着的时候 readerEnabled 返回 undefined：不参与判断，作业照注册。
    const { scheduler, jobRuntime } = schedulerFor({ readerEnabled: () => undefined })
    scheduler.initialize()
    expect(jobRuntime.setSchedule).toHaveBeenCalledTimes(2)
  })

  it('honours the reader switch once it is unlocked — turning the source off removes the definitions', () => {
    let readerOn = true
    const { scheduler, jobRuntime } = schedulerFor({ readerEnabled: () => readerOn })
    scheduler.initialize()
    expect(jobRuntime.setSchedule).toHaveBeenCalledTimes(2)

    readerOn = false
    jobRuntime.setSchedule.mockClear()
    jobRuntime.removeSchedule.mockClear()
    scheduler.syncSchedule()
    expect(jobRuntime.setSchedule).not.toHaveBeenCalled()
    expect(jobRuntime.removeSchedule.mock.calls.map(call => call[0])).toEqual([narwhalCalendarTickPolicy.definitionId, narwhalCalendarSweepPolicy.definitionId])
  })

  it('removes both definitions on dispose', () => {
    const { scheduler, jobRuntime } = schedulerFor()
    scheduler.initialize()
    scheduler.dispose()
    expect(jobRuntime.removeSchedule.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

describe('日扫启动自检', () => {
  const sweepId = 'market-intelligence.refreshNarwhalCalendarSweep.automatic'
  const setup = (runs: readonly { status: string; startedAt: string; completedAt?: string }[]) => {
    const jobRuntime = { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn(),
      enqueueDefinition: vi.fn(async () => ({})), listRuns: vi.fn(() => runs as never) }
    const scheduler = createNarwhalCalendarScheduler({
    readSourceGate: async () => ({ visibility: 'visible', enabled: true }), jobRuntime: jobRuntime as never,
      runtime: { run: vi.fn() } as never, now: () => Date.parse('2026-11-13T10:30:00.000Z'), hasCredential: () => true })
    scheduler.initialize()
    return jobRuntime
  }

  it('从没成功跑过 → 启动就排一次（没有 24 小时空窗）', () => {
    const jobRuntime = setup([])
    expect(jobRuntime.enqueueDefinition).toHaveBeenCalledTimes(1)
    expect(jobRuntime.enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({ id: sweepId }))
  })

  it('一小时前刚成功 → 不跑（不为重启白拉一遍）', () => {
    const jobRuntime = setup([{ status: 'completed', startedAt: '2026-11-13T09:30:00.000Z', completedAt: '2026-11-13T09:31:00.000Z' }])
    expect(jobRuntime.enqueueDefinition).not.toHaveBeenCalled()
  })

  it('上次成功已 25 小时 → 补跑一次', () => {
    const jobRuntime = setup([{ status: 'completed', startedAt: '2026-11-12T08:00:00.000Z', completedAt: '2026-11-12T08:05:00.000Z' }])
    expect(jobRuntime.enqueueDefinition).toHaveBeenCalledTimes(1)
  })

  it('上次是失败不算成功 → 仍然补跑', () => {
    const jobRuntime = setup([{ status: 'failed', startedAt: '2026-11-13T09:40:00.000Z', completedAt: '2026-11-13T09:41:00.000Z' }])
    expect(jobRuntime.enqueueDefinition).toHaveBeenCalledTimes(1)
  })
})

describe('zsh 流水：Narwhal 各 feed 每轮一行', () => {
  function streamHarness(options: Readonly<{ gateEnabled?: boolean; result?: unknown }> = {}) {
    const handlers = new Map<string, (payload: unknown) => Promise<void>>()
    const jobRuntime = {
      registerHandler: vi.fn((id: string, handler: (payload: unknown) => Promise<void>) => { handlers.set(id, handler) }),
      setSchedule: vi.fn(), removeSchedule: vi.fn(), enqueueDefinition: vi.fn(), listRuns: vi.fn(() => [])
    }
    const runtime = {
      run: vi.fn(async () => options.result ?? ({
        collector: { state: 'completed', pages: 1, releases: 5 }, firstPublishedCaptured: 5, counts: {}
      }))
    }
    const scheduler = createNarwhalCalendarScheduler({
      readSourceGate: async () => ({ visibility: 'visible', enabled: options.gateEnabled ?? true }),
      jobRuntime: jobRuntime as never,
      runtime: runtime as never,
      now: () => Date.parse('2026-11-13T00:00:00Z'),
      hasCredential: () => true
    })
    return { scheduler, handlers }
  }

  it('完成：三个 Narwhal feed 各一行，经济数据带新增数', async () => {
    resetHallStreamForTests()
    resetHallStreamLanguageForTests()
    const { scheduler, handlers } = streamHarness()
    scheduler.initialize()
    await handlers.get(narwhalCalendarTickPolicy.handlerId)!({})
    expect(readHallLines().map((line) => line.text)).toEqual([
      '丑牛 · 定时采集 · Narwhal 经济数据 · 完成 · 新增 5 条',
      '丑牛 · 定时采集 · Narwhal 金融事件 · 完成',
      '丑牛 · 定时采集 · Narwhal 央行活动 · 完成'
    ])
    expect(readHallLines().every((line) => line.routine === true && line.roleColor === undefined)).toBe(true)
  })

  it('跳过/已停用与失败都写对应行，不静默', async () => {
    resetHallStreamForTests()
    resetHallStreamLanguageForTests()
    const disabled = streamHarness({ gateEnabled: false })
    disabled.scheduler.initialize()
    await disabled.handlers.get(narwhalCalendarTickPolicy.handlerId)!({})
    expect(readHallLines()[0]?.text).toBe('丑牛 · 定时采集 · Narwhal 经济数据 · 已跳过 · 这个数据源已停用')

    resetHallStreamForTests()
    const failed = streamHarness({ result: { collector: { state: 'failed', failureCode: 'rate-limited', pagesRead: 1, releases: 0 }, firstPublishedCaptured: 0, counts: {} } })
    failed.scheduler.initialize()
    await expect(failed.handlers.get(narwhalCalendarSweepPolicy.handlerId)!({})).rejects.toThrow()
    const line = readHallLines()[0]!
    expect(line.text).toBe('丑牛 · 定时采集 · Narwhal 经济数据 · 失败 · 被数据源限流，稍后会自动重试')
    expect(line.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
  })
})
