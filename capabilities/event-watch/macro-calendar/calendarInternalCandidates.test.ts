import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { CalendarBroadcastEvent } from '@capabilities/event-watch'
import {
  DEFAULT_CALENDAR_REMINDER_SETTINGS, calendarTableNotificationSentence, configureCalendarInternalCandidateWriter,
  registerCalendarEventReminderJob, registerCalendarNotificationAuthorPort, registerCalendarNotificationCopyPort,
  resetCalendarPortsForTest, resetCalendarInternalCandidateWriterForTest, createCalendarPushUpcomingService,
  type CalendarEventReminderDeps, type CalendarInternalCandidateInput
} from '@capabilities/event-watch'
import { retryCalendarBroadcastBatch } from './calendarBroadcastRetry'

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => 'zodiac-ox' })
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => {
  resetCalendarPortsForTest()
  resetCalendarInternalCandidateWriterForTest()
})

const ACCEPTED_AND_PUSHED = {
  kind: 'accepted', recordId: 'notification-1', levels: ['channel'] as const, suppressedLevels: [] as const,
  delivery: { push: { state: 'sent-accepted' as string, reason: undefined as string | undefined } }
}

function event(overrides: Partial<CalendarBroadcastEvent> = {}): CalendarBroadcastEvent {
  return {
    eventKey: 'US|US.CPI.SA.YOY|2026-M10|2026-11-13', title: 'CPI 年率', countryName: '美国',
    countryCode: 'US', scheduledAt: '2026-11-07T13:00:00.000Z', importance: 'high', tier: 1,
    instantKind: 'start', periodKey: '2026-11', consensus: '3.1%',
    official: { kind: 'verified', agency: 'BLS', url: 'https://www.bls.gov/cpi' }, ...overrides
  }
}

function collectWriter() {
  const calls: CalendarInternalCandidateInput[] = []
  configureCalendarInternalCandidateWriter((input) => {
    calls.push(input)
    return { ok: true, candidate: { id: `cand-${calls.length}`, status: 'pending_gate' }, idempotent: false }
  })
  return calls
}

function harness(input: Readonly<{
  events?: readonly CalendarBroadcastEvent[]
  now?: string
  receipt?: unknown
  dayType?: CalendarEventReminderDeps['readDayTypeSources']
}> = {}) {
  const submit = vi.fn(async (_request: NotificationSubmitRequest) => input.receipt ?? ACCEPTED_AND_PUSHED)
  let handler: (() => Promise<unknown>) | undefined
  registerCalendarEventReminderJob({
    registerHandler: (_id: string, value: () => Promise<unknown>) => { handler = value },
    setSchedule: () => undefined,
    removeSchedule: () => undefined
  } as never, {
    readSettings: () => ({ state: 'readable' as const, settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true } }),
    readEvents: () => ({ state: 'available' as const, events: input.events ?? [event()] }),
    submit: submit as never,
    now: () => input.now ?? '2026-11-07T12:00:00.000Z',
    timeZone: () => 'Asia/Shanghai',
    recordBroadcast: () => undefined,
    ...(input.dayType === undefined ? {} : { readDayTypeSources: input.dayType }),
    log: () => undefined
  })
  return { run: async () => { await handler!() }, submit }
}

describe('发布前播报 → 素材池（§9.45.3）', () => {
  it('delivered 一拍：带机构预期/verified 官网的 item 各投一条素材；无事实的不送', async () => {
    const calls = collectWriter()
    const h = harness({
      events: [
        event(),
        event({
          eventKey: 'US|US.GDP|2026-Q3|2026-11-13', title: 'GDP 年化季率', metricKey: 'US.GDP.SA.ANNUALIZED_QOQ',
          consensus: undefined, official: { kind: 'pending' }, tier: 2, importance: 'medium'
        }),
        event({
          eventKey: 'US|US.NFP|2026-11|2026-11-13', title: '非农就业', metricKey: 'US.NONFARM.SA.CHANGE',
          consensus: undefined, official: { kind: 'verified', agency: 'BLS', url: 'https://www.bls.gov/ces' }
        })
      ]
    })
    await h.run()
    // 第 2 条没有任何可核事实（无 consensus + official pending）→ 不送。
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({
      pool: 'material', contentKind: 'text', title: 'CPI 年率 · 美国',
      sourceKind: 'analysis',
      sourceRef: 'calendar-broadcast:US|US.CPI.SA.YOY|2026-M10|2026-11-13:2026-11-07T13:00:00.000Z',
      idempotencyKey: 'calendar-broadcast:US|US.CPI.SA.YOY|2026-M10|2026-11-13:2026-11-07T13:00:00.000Z',
      sourceLabel: '丑牛 · 事件监听台', providerLabel: '丑牛 · 事件监听台',
      providerKind: 'agent', providerId: 'zodiac-ox',
      sourcePublishedAt: Date.parse('2026-11-07T13:00:00.000Z'),
      eventAt: Date.parse('2026-11-07T13:00:00.000Z')
    })
    expect(calls[0]!.text).toContain('CPI 年率 · 美国')
    expect(calls[0]!.text).toContain('期次：2026-11')
    expect(calls[0]!.text).toContain('发布时刻：11/07 21:00')
    expect(calls[0]!.text).toContain('机构预期：3.1%')
    expect(calls[0]!.text).toContain('官网来源：BLS · https://www.bls.gov/cpi')
    // 文本不写方向/实际值/预测。
    expect(calls[0]!.text).not.toContain('实际值')
    expect(calls[0]!.text).not.toContain('前值')
    // 第 3 条只有 verified 官网，也合格。
    expect(calls[1]!.text).toContain('官网来源：BLS · https://www.bls.gov/ces')
    expect(calls[1]!.text).not.toContain('机构预期')
  })

  it('同一事件同一场多档：幂等键相同，写口只产生一条素材', async () => {
    const seen = new Map<string, CalendarInternalCandidateInput>()
    configureCalendarInternalCandidateWriter((input) => {
      const existed = seen.has(input.idempotencyKey)
      if (!existed) seen.set(input.idempotencyKey, input)
      return { ok: true, candidate: { id: 'cand-1', status: 'pending_gate' }, idempotent: existed }
    })
    // 同一场发布（14:00Z）：12:00 命中 2h 档、13:00 命中 1h 档。
    const atTwoHours = harness({ events: [event({ scheduledAt: '2026-11-07T14:00:00.000Z' })], now: '2026-11-07T12:00:00.000Z' })
    await atTwoHours.run()
    const atOneHour = harness({ events: [event({ scheduledAt: '2026-11-07T14:00:00.000Z' })], now: '2026-11-07T13:00:00.000Z' })
    await atOneHour.run()
    expect(seen.size).toBe(1)
    expect([...seen.keys()]).toEqual(['calendar-broadcast:US|US.CPI.SA.YOY|2026-M10|2026-11-13:2026-11-07T14:00:00.000Z'])
  })

  it('提交失败 / 平台合并 / skipped 不送素材', async () => {
    const calls = collectWriter()
    const failed = harness({ receipt: { kind: 'accepted', delivery: { push: { state: 'failed', reason: 'channel-rejected' } } } })
    await failed.run()
    expect(calls).toHaveLength(0)
    const merged = harness({ receipt: { kind: 'merged' } })
    await merged.run()
    expect(calls).toHaveLength(0)
    // 不在窗口内（already-started）→ 只落 skipped，不送。
    const skipped = harness({ events: [event({ scheduledAt: '2026-11-07T11:00:00.000Z' })], now: '2026-11-07T12:00:00.000Z' })
    await skipped.run()
    expect(calls).toHaveLength(0)
  })

  it('daytype 那一拍 delivered 不送素材（日期类不投）', async () => {
    const calls = collectWriter()
    const h = harness({
      events: [],
      now: '2026-12-17T12:00:00.000Z', // Asia/Shanghai 20:00：前一日 20:00 的日期类那一拍
      dayType: (day) => ({
        day,
        closures: { state: 'available', closed: null },
        optionExpiry: { state: 'listed', label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } }
      })
    })
    await h.run()
    expect(h.submit).toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })

  it('重试那一路 delivered 也送素材', async () => {
    const calls = collectWriter()
    const jobEvent = event()
    const result = await retryCalendarBroadcastBatch({
      listAttempts: () => [{
        id: 'auto:calendar-broadcast:US:2026-11-07T13:00:00.000Z:60',
        batchId: 'auto:calendar-broadcast:US:2026-11-07T13:00:00.000Z:60',
        trigger: 'auto', slot: '1h', scheduledAt: jobEvent.scheduledAt!,
        items: ['CPI 年率'], itemCount: 1, summary: 'CPI 年率',
        submitState: 'failed', failureCode: 'missed-window',
        submittedAt: '2026-11-06T13:00:00.000Z', attempt: 1
      }],
      readEvents: () => ({ state: 'available' as const, events: [jobEvent] }),
      submit: async () => ACCEPTED_AND_PUSHED as never,
      recordBroadcast: () => undefined,
      now: () => '2026-11-07T12:00:00.000Z',
      timeZone: () => 'Asia/Shanghai'
    }, { scheduledAt: jobEvent.scheduledAt!, triggerMode: 'auto' })
    expect(result.state).toBe('queued')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      pool: 'material',
      sourceRef: 'calendar-broadcast:US|US.CPI.SA.YOY|2026-M10|2026-11-13:2026-11-07T13:00:00.000Z'
    })
  })

  it('手动播报 delivered 也送素材（按事件事实筛可核项；日期类不送）', async () => {
    const calls = collectWriter()
    const push = createCalendarPushUpcomingService({
      readEvents: () => ({ state: 'available' as const, events: [event()] }),
      submit: async () => ACCEPTED_AND_PUSHED as never,
      timeZone: () => 'Asia/Shanghai',
      now: () => '2026-11-07T12:00:00.000Z',
      readDayTypeSources: (day) => ({
        day,
        closures: { state: 'available', closed: null },
        optionExpiry: { state: 'not-listed' }
      })
    })
    const result = await push()
    expect(result.state).toBe('sent')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.sourceRef).toBe('calendar-broadcast:US|US.CPI.SA.YOY|2026-M10|2026-11-13:2026-11-07T13:00:00.000Z')
  })

  it('候选写失败只记日志，不影响播报 delivered 结果', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      configureCalendarInternalCandidateWriter(() => ({ ok: false, reason: 'invalid-shape', detail: 'bad' }))
      const h = harness()
      await h.run()
      expect(h.submit).toHaveBeenCalledTimes(1)
      expect(spy.mock.calls.some((call) => String(call[0]).includes('MI_CALENDAR_CANDIDATE_WRITE_FAILED'))).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})
