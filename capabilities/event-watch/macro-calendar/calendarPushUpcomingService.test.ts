import { describe, expect, it, vi } from 'vitest'

import { createCalendarPushUpcomingService } from './calendarPushUpcomingService'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'

/**
 * 手动触发丑牛播报的**提交一跳**（用户 2026-12-04）：只送手机、官网页至多一个、空窗口不发。
 */
const NOW = '2026-12-04T12:00:00.000Z'
const TZ = 'Asia/Shanghai'
const event = (over: Partial<CalendarBroadcastEvent> = {}): CalendarBroadcastEvent => ({
  eventKey: 'e1', title: '非农就业人数', countryName: '美国',
  scheduledAt: '2026-12-05T06:00:00.000Z', importance: 'high', tier: 1, instantKind: 'start', ...over
})

/** 默认回执：记录落了库、手机那一跳被通道受理（记录行只在真发出去时写）。 */
const ACCEPTED_AND_PUSHED = { kind: 'accepted', delivery: { push: { state: 'sent-accepted' } } }

/**
 * 默认日期类源：这一天没有到期、没有休市、没有结构日（`none` 不是「读不到」）。
 * 传 `undefined` 表示**这一路没接线**，服务必须按读不到处理。
 */
const NO_DAY_TYPE = (day: string) => ({
  day,
  closures: { state: 'available' as const, closed: null, earlyClose: null },
  optionExpiry: { state: 'not-listed' as const }
})

function harness(
  events: readonly CalendarBroadcastEvent[],
  receipt: unknown = ACCEPTED_AND_PUSHED,
  readDayTypeSources: ((day: string) => unknown) | null = NO_DAY_TYPE as never
) {
  const submit = vi.fn(async (_request: unknown) => receipt)
  const recordBroadcast = vi.fn()
  const log = vi.fn()
  const run = createCalendarPushUpcomingService({
    readEvents: () => ({ state: 'available' as const, events }), submit: submit as never, timeZone: () => TZ, now: () => NOW,
    ...(readDayTypeSources === null ? {} : { readDayTypeSources: readDayTypeSources as never }),
    recordBroadcast,
    log
  })
  return { run, submit, recordBroadcast, log }
}

describe('手动触发丑牛：提交一跳', () => {
  it('只送手机：收窄到 channel，且不产生分析运行', async () => {
    const { run, submit } = harness([event()])
    await run()
    const request = submit.mock.calls[0]![0] as Record<string, unknown>
    expect(request['narrowedDisruptionLevels']).toEqual(['channel'])
    expect(request).not.toHaveProperty('eventGroupId')
  })

  it('手动播报也不挂官网页：actions 恒为空、正文无 URL（用户 2026-12-04）', async () => {
    const { run, submit } = harness([event({ officialUrl: 'https://www.bls.gov/x' })])
    await run()
    const request = submit.mock.calls[0]![0] as { actions: unknown[]; rendered: Record<string, { body: string }> }
    expect(request.actions).toEqual([])
    expect(request.rendered['zh-CN']!.body).not.toContain('http')
  })

  it('24 小时内没有 → 不发空推送，回 empty', async () => {
    const { run, submit } = harness([])
    expect(await run()).toEqual({ state: 'empty', reason: 'nothing-in-window' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('成功时点名通道（多通道是合法配置，不替读者挑一条）', async () => {
    const { run } = harness([event()], {
      kind: 'accepted',
      delivery: { push: { state: 'sent-accepted' }, channels: [{ channelName: '手机 A' }, { channelName: '手机 B' }] }
    })
    expect(await run()).toEqual({ state: 'sent', channels: ['手机 A', '手机 B'], items: 1, overflow: 0 })
  })

  it('日期类（12-07 期权到期）进同一条消息：与发布类同一个窗口（用户 2026-12-06）', async () => {
    const seen: string[] = []
    const { run, submit } = harness([event()], ACCEPTED_AND_PUSHED, ((day: string) => {
      seen.push(day)
      return {
        day,
        closures: { state: 'available' as const, closed: null, earlyClose: null },
        optionExpiry: { state: 'listed' as const, label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } }
      }
    }) as never)
    expect(await run()).toMatchObject({ state: 'sent', items: 2 })
    // 「明天」＝读者时区的次日：NOW 是 12-04 20:00 北京，说明天（12-05）。
    expect(seen).toEqual(['2026-12-05'])
    const request = submit.mock.calls[0]![0] as { rendered: Record<string, { body: string }> }
    expect(request.rendered['zh-CN']!.body).toContain('12/05 · 期权到期')
  })

  it('每点一次都留一行 MI_CALENDAR_MANUAL_PUSH：成功也记（2026-12-06 那次一点痕迹都没有）', async () => {
    const { run, log } = harness([event()])
    expect(await run()).toMatchObject({ state: 'sent', items: 1 })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]![0]).toMatchObject({
      marker: 'MI_CALENDAR_MANUAL_PUSH', ok: true, eventCount: 1, channelState: 'sent-accepted'
    })
  })

  it('空窗口也留一行：failureCode=nothing-in-window（「没发」与「没记」从此分得开）', async () => {
    const { run, log } = harness([])
    expect(await run()).toMatchObject({ state: 'empty' })
    expect(log.mock.calls[0]![0]).toMatchObject({
      marker: 'MI_CALENDAR_MANUAL_PUSH', ok: false, failureCode: 'nothing-in-window'
    })
  })

  it('日期类那一路没接线：日志写 detail=day-type-source-not-wired（这就是 22:0x 那次）', async () => {
    const { run, log } = harness([event()], ACCEPTED_AND_PUSHED, null)
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'option-expiry-unreadable' })
    expect(log.mock.calls[0]![0]).toMatchObject({
      ok: false, failureCode: 'option-expiry-unreadable', detail: 'day-type-source-not-wired'
    })
  })

  it('日期类源读不到 → 不开天窗：日志里带源侧原始理由', async () => {
    const { run, log } = harness([event()], ACCEPTED_AND_PUSHED, ((day: string) => ({
      day, closures: { state: 'available' as const, closed: null, earlyClose: null },
      optionExpiry: { state: 'unavailable' as const, reason: 'round-stale' }
    })) as never)
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'option-expiry-unreadable' })
    expect(log.mock.calls[0]![0]).toMatchObject({ failureCode: 'option-expiry-unreadable', detail: 'option-expiry:round-stale' })
  })

  it('日期类源读不到 → 不发，回具名原因（不许说「未来没有」）', async () => {
    const { run, submit } = harness([event()], ACCEPTED_AND_PUSHED, ((day: string) => ({
      day,
      closures: { state: 'unavailable' as const, reason: 'table-missing' }
    })) as never)
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'closures-unreadable' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('日期类那一路没接线 → 同样不发（未接线不是「没有」）', async () => {
    const { run, submit } = harness([event()], ACCEPTED_AND_PUSHED, null)
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'option-expiry-unreadable' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('提交成功但手机那一跳被拒 → 回 failed 具名原因，记录里落一行 failed（2026-12-06 的真身）', async () => {
    const { run, recordBroadcast } = harness([event()], {
      kind: 'accepted',
      delivery: { push: { state: 'failed', reason: 'channel-rejected' } }
    })
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'channel-rejected' })
    // 用户 2026-12-09：点了没发出去也要留痕——以前只有 app.log 里那一行。
    expect(recordBroadcast).toHaveBeenCalledTimes(1)
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      trigger: 'manual', slot: 'manual', items: ['非农就业人数 · 美国'],
      submit: { state: 'failed', failureCode: 'channel-rejected' }
    })
  })

  it('发到手机了 → 记录行是 delivered，对象名逐条进记录（条数不再另报）', async () => {
    const { run, recordBroadcast } = harness([event()])
    expect((await run()).state).toBe('sent')
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      trigger: 'manual', slot: 'manual', items: ['非农就业人数 · 美国'],
      // 成功行与自动播报同一口径：`objectNames` 放纯指标名（不带国家），殿上的对象就用它。
      // 缺了它，内容模块只能退回 `items`，那一行于是印成「非农就业人数 · 美国」。
      objectNames: ['非农就业人数'],
      summary: '1 条 · 手动触发', submit: { state: 'delivered' }
    })
    expect(recordBroadcast.mock.calls[0]![0]).not.toHaveProperty('itemCount')
  })

  it('被平台拒收 → 回具名拒绝码（界面据此说人话，不裸码上屏）', async () => {
    const { run } = harness([event()], { kind: 'rejected', reason: 'daily-limit-reached' })
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'daily-limit-reached' })
  })

  it('日历读不到 → failed + calendar-unreadable（**不是**「没有要关注的发布」）', async () => {
    const submit = vi.fn(async () => ({ kind: 'accepted' }))
    const run = createCalendarPushUpcomingService({
      readEvents: () => ({ state: 'unavailable' as const, reason: 'calendar-unreadable' }),
      submit: submit as never, timeZone: () => TZ, now: () => NOW
    })
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'calendar-unreadable' })
    expect(submit).not.toHaveBeenCalled()
  })
})
