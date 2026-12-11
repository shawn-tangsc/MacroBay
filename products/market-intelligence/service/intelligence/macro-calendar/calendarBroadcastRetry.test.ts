import { describe, expect, it, vi } from 'vitest'

import type { CalendarBroadcastLogRow, CalendarBroadcastLogWrite } from './calendarBroadcastLog'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'
import { retryCalendarBroadcastBatch } from './calendarBroadcastRetry'

/**
 * 复盘区「再试一次」（Chief 判据）：同一批（scheduledAt + triggerMode）经**自动播报那同一条写入口**
 * 再发一次——同一 submit、同一 recordBroadcast、同一请求拼装与同一交付判定。
 *
 * 四条硬判据：
 * ① 另开写入口 → 红（这里只给 `recordBroadcast` 一个落点，写了别处就没有行）；
 * ② 只重排一条 → 不动别档（另一批的行一条都不多）；
 * ③ 已交付的行给入口 → 红（已交付就拒绝，不覆盖）；
 * ④ 窗口外重试不真发 → 红（事件还没开始、但 15 分钟窗口早过了，也必须发出去）。
 */
const scheduledAt = '2026-12-11T13:30:00.000Z'
const nowIso = '2026-12-11T12:50:00.000Z' // 事件 40 分钟后：1h 那一档的窗口早过了

function row(over: Partial<CalendarBroadcastLogRow> & Pick<CalendarBroadcastLogRow, 'id'>): CalendarBroadcastLogRow {
  return {
    // 夹具里的 id 就是批身份（没有状态尾巴）；真库里 `batchId` 由记录模块从 id 剥出来。
    batchId: over.id,
    trigger: 'auto', slot: '1h', scheduledAt, items: ['美国 非农就业'], itemCount: 1,
    summary: '美国 非农就业', submitState: 'failed', failureCode: 'missed-window',
    submittedAt: '2026-12-10T13:30:00.000Z', attempt: 1, ...over
  }
}

const event: CalendarBroadcastEvent = {
  eventKey: 'US|NONFARM|2026-11', title: '非农就业', metricKey: 'US.NONFARM.SA.CHANGE',
  countryCode: 'US', countryName: '美国', scheduledAt, tier: 1, importance: 'high'
} as CalendarBroadcastEvent

function deps(input: Readonly<{
  rows: readonly CalendarBroadcastLogRow[]
  events?: readonly CalendarBroadcastEvent[]
  state?: 'available' | 'unavailable'
  receipt?: unknown
  throwOnSubmit?: boolean
}>) {
  const records: CalendarBroadcastLogWrite[] = []
  const submit = vi.fn(async () => {
    if (input.throwOnSubmit === true) throw new Error('submit-boom')
    return input.receipt ?? { kind: 'accepted', delivery: { push: { state: 'sent-accepted' } } }
  })
  return {
    records,
    submit,
    value: {
      listAttempts: () => input.rows,
      readEvents: () => input.state === 'unavailable'
        ? { state: 'unavailable' as const, reason: 'calendar-unreadable' as const }
        : { state: 'available' as const, events: input.events ?? [event] },
      submit: submit as never,
      recordBroadcast: (next: CalendarBroadcastLogWrite) => { records.push(next) },
      now: () => nowIso,
      timeZone: () => 'Asia/Shanghai'
    }
  }
}

describe('播报复盘：再试一次', () => {
  it('④ 窗口外也真发：事件还没开始，15 分钟窗口早过了，这一批仍发出去', async () => {
    const setup = deps({ rows: [row({ id: 'auto:calendar-broadcast:US:1h:failed' })] })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'queued', attempt: 2 })
    // 真的走了那一次提交（不是「重排了又被窗口判掉」）。
    expect(setup.submit).toHaveBeenCalledTimes(1)
    expect(setup.records).toHaveLength(1)
    expect(setup.records[0]).toMatchObject({
      trigger: 'auto', slot: '1h', scheduledAt,
      submit: { state: 'delivered' }, attempt: 2,
      retryOf: 'auto:calendar-broadcast:US:1h:failed'
    })
  })

  it('③ 已交付的那一批拒绝重发，也不覆盖那一行', async () => {
    const setup = deps({ rows: [
      row({ id: 'auto:calendar-broadcast:US:1h:failed', submitState: 'failed' }),
      row({ id: 'auto:calendar-broadcast:US:1h:submitted#2', submitState: 'submitted', attempt: 2 })
    ] })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'already-delivered' })
    expect(setup.submit).not.toHaveBeenCalled()
    expect(setup.records).toHaveLength(0)
  })

  it('② 只重排这一批：另一批（别的发布时刻）一条都不动', async () => {
    const other = '2026-12-11T15:00:00.000Z'
    const setup = deps({ rows: [
      row({ id: 'auto:calendar-broadcast:US:1h:failed' }),
      row({ id: 'auto:calendar-broadcast:CA:1h:failed', scheduledAt: other, items: ['加拿大 就业'] })
    ] })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toMatchObject({ state: 'queued' })
    expect(setup.submit).toHaveBeenCalledTimes(1)
    // 写出来那一行只属于被点的那一批。
    expect(setup.records).toHaveLength(1)
    expect(setup.records[0]!.scheduledAt).toBe(scheduledAt)
  })

  it('② 记录里只有别的批：说找不到，不拿别的批凑', async () => {
    const setup = deps({ rows: [row({ id: 'auto:calendar-broadcast:CA:1h:failed',
      scheduledAt: '2026-12-11T15:00:00.000Z', items: ['加拿大 就业'] })] })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'not-found' })
    expect(setup.submit).not.toHaveBeenCalled()
  })

  it('① 走的还是那一个写入口：交付判定用同一条判据，手机没到就记失败带码', async () => {
    const setup = deps({ rows: [row({ id: 'auto:calendar-broadcast:US:1h:failed' })],
      receipt: { kind: 'accepted', delivery: { push: { state: 'failed', reason: 'channel-rejected' } } } })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'not-delivered' })
    expect(setup.records[0]!.submit).toEqual({ state: 'failed', failureCode: 'channel-rejected' })
    expect(setup.records[0]).toMatchObject({ attempt: 2 })
  })

  it('事件已经开始：不补一条「还有 N 分钟」的假提醒', async () => {
    const setup = deps({ rows: [row({ id: 'auto:calendar-broadcast:US:1h:failed' })] })
    const started = { ...setup.value, now: () => '2026-12-11T13:31:00.000Z' }
    await expect(retryCalendarBroadcastBatch(started, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'event-started' })
    expect(setup.submit).not.toHaveBeenCalled()
  })

  it('手动/日期类这些没有提前量的档：不支持重试（不编分钟数）', async () => {
    const setup = deps({ rows: [row({ id: 'auto:x:failed', slot: 'manual' })] })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'not-retryable' })
  })

  it('日历读不到 / 这批事件已经不在：分开的拒绝理由，不冒充发布', async () => {
    const unreadable = deps({ rows: [row({ id: 'auto:x:failed' })], state: 'unavailable' })
    await expect(retryCalendarBroadcastBatch(unreadable.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'calendar-unreadable' })
    const gone = deps({ rows: [row({ id: 'auto:x:failed' })], events: [] })
    await expect(retryCalendarBroadcastBatch(gone.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'events-gone' })
  })

  it('提交这一跳自己炸了：也落一行失败，读者可以再试', async () => {
    const setup = deps({ rows: [row({ id: 'auto:x:failed' })], throwOnSubmit: true })
    await expect(retryCalendarBroadcastBatch(setup.value, { scheduledAt, triggerMode: 'auto' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'submit-error' })
    expect(setup.records[0]!.submit).toEqual({ state: 'failed', failureCode: 'submit-error' })
  })
})
