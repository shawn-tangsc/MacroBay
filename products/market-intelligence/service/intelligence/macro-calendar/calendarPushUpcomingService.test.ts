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

function harness(events: readonly CalendarBroadcastEvent[], receipt: unknown = ACCEPTED_AND_PUSHED) {
  const submit = vi.fn(async (_request: unknown) => receipt)
  const recordBroadcast = vi.fn()
  const run = createCalendarPushUpcomingService({
    readEvents: () => ({ state: 'available' as const, events }), submit: submit as never, timeZone: () => TZ, now: () => NOW,
    recordBroadcast
  })
  return { run, submit, recordBroadcast }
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

  it('提交成功但手机那一跳被拒 → 回 failed 具名原因，且不写播报记录（2026-12-06 的真身）', async () => {
    const { run, recordBroadcast } = harness([event()], {
      kind: 'accepted',
      delivery: { push: { state: 'failed', reason: 'channel-rejected' } }
    })
    expect(await run()).toEqual({ state: 'failed', reasonCode: 'channel-rejected' })
    expect(recordBroadcast).not.toHaveBeenCalled()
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
