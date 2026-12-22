import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * **角色表里取不到作者时，这一趟不发**（Chief 2026-12-15）。
 *
 * 以前两处播报写死 `macro-event-analyst`——那是个已退役的角色，读者在手机上回复一条播报，
 * 问题会被交给一个不存在的智能体。改成按角色表取之后必须定下「取不到怎么办」：
 * **不许回落退役 id**，也不许偷偷换成另一个看起来像的角色；这一趟干脆不发。
 *
 * 这一条单独成文件：`agentRoles` 是编译期常量，正常情况下永远取得到，只有把取口打空才走得到这个分支。
 * 放在同一个文件里会把其余用例的角色都改成空，测到的就不是真实装配了。
 */
const authorSpy = vi.hoisted(() => ({ author: undefined as string | undefined }))

import {
  registerCalendarNotificationAuthorPort, resetCalendarPortsForTest
} from '@capabilities/event-watch'

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => authorSpy.author })
})
afterEach(() => resetCalendarPortsForTest())

const { registerCalendarEventReminderJob } = await import('@capabilities/event-watch')
const { DEFAULT_CALENDAR_REMINDER_SETTINGS } = await import('@capabilities/event-watch')

const NOW = '2026-12-04T09:00:00.000Z'

/** 还剩 58 分钟：落在 1 小时档的窗口里，必然有一条候选（否则下面的断言测的是「没播」。 */
const release = {
  eventKey: 'obs-1', title: '非农就业人数', countryName: '美国',
  scheduledAt: '2026-12-04T09:58:00.000Z', importance: 'high' as const, tier: 1 as const, instantKind: 'start' as const
}

function harness() {
  const submit = vi.fn(async (_request: unknown) => ({ kind: 'accepted', delivery: { push: { state: 'sent-accepted' } } }))
  const recordBroadcast = vi.fn()
  const job = registerCalendarEventReminderJob(
    { registerHandler: () => ({ dispose: () => undefined }) as never, setSchedule: () => undefined, removeSchedule: () => undefined },
    {
      readSettings: () => ({ state: 'readable', settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true } }),
      readEvents: () => ({ state: 'available' as const, events: [release] }),
      submit,
      now: () => NOW,
      timeZone: () => 'Asia/Shanghai',
      recordBroadcast
    }
  )
  return { job, submit, recordBroadcast }
}

describe('角色表取不到播报作者', () => {
  it('整趟不发，也不回落到已退役的 macro-event-analyst', async () => {
    authorSpy.author = undefined
    const { job, submit, recordBroadcast } = harness()
    const result = await job.runOnce()

    // 一条都不许发：宁可这一拍没有播报，也不把读者的问题交给一个不存在的角色。
    expect(submit).not.toHaveBeenCalled()
    expect(result.submitted).toEqual([])
    // 但也不许静默：那一条候选在记录里留一行「没发」，带具名原因（码不上屏，界面上是「这次没发到手机」）。
    const rows = recordBroadcast.mock.calls.map(([row]) => row as { submit: { state: string; failureCode?: string } })
    expect(rows.length).toBeGreaterThan(0)
    expect(rows[0]!.submit.state).toBe('skipped')
    expect(rows[0]!.submit.failureCode).toBe('agent-role-missing')
  })

  it('取得到时照常发（同一个取口，证明上面那条不是把功能关掉了）', async () => {
    authorSpy.author = 'some-real-agent-id'
    const { job, submit } = harness()
    await job.runOnce()
    expect(submit).toHaveBeenCalledTimes(1)
    expect((submit.mock.calls[0]![0] as { sourceAgentId?: string }).sourceAgentId).toBe('some-real-agent-id')
  })
})
