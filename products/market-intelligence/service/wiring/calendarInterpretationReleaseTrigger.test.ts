import { describe, expect, it, vi } from 'vitest'

import { registerCalendarEventReminderJob } from '../intelligence/macro-calendar/calendarEventReminderJob'
import {
  runCalendarInterpretationRelease, setCalendarInterpretationReleaseRunner
} from '../intelligence/macro-calendar/interpretation/calendarInterpretationReleaseBridge'
import { DEFAULT_CALENDAR_REMINDER_SETTINGS } from '../../contracts/calendarEventReminder'
import type { CalendarBroadcastEvent } from '../intelligence/macro-calendar/calendarReleaseBroadcast'

/**
 * **解读的自动触发只跟「发布到点」那条链走**（用户 2026-12-15：
 * 「第一时间拿到最新发布的解读」「已经过了就过了」「解读是解读，补值是补值」）。
 *
 * 两条判据：
 * ① 播报那一拍读到**刚到的发布**（最近 5 分钟内到点）→ 同一次触发里就把这一下交给解读链
 *    （`runCalendarInterpretationRelease`），不经任何别的定时 tick；
 * ② **补值那条链不触发解读**：网上回补写值不会喊这一声（所以也绝不会冒出解读/重推）。
 */
const NOW = '2026-12-15T02:00:00.000Z'

function releasedEvent(minutesAgo: number): CalendarBroadcastEvent {
  return {
    eventKey: `observation-${minutesAgo}`, title: 'ISM 服务业', countryName: '美国', countryCode: 'US',
    scheduledAt: new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString(),
    importance: 'high', tier: 1, instantKind: 'start'
  }
}

function reminderJob(events: readonly CalendarBroadcastEvent[], onReleaseLanded: () => void) {
  return registerCalendarEventReminderJob(
    { registerHandler: () => undefined, setSchedule: () => undefined, removeSchedule: () => undefined },
    {
      readSettings: () => ({ state: 'readable' as const,
        settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true } }),
      readEvents: () => ({ state: 'available' as const, events }),
      submit: (async () => ({ kind: 'accepted' as const })) as never,
      now: () => NOW, timeZone: () => 'Asia/Shanghai',
      recordBroadcast: () => undefined, log: () => undefined,
      onReleaseLanded
    } as never
  )
}

describe('① 发布到点：同一拍里就把这一下交给解读', () => {
  it('刚过去 2 分钟的发布 → 这一拍喊一次（不经任何别的定时器）', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(2)], onReleaseLanded).runOnce()
    expect(onReleaseLanded, '发布到点没喊解读').toHaveBeenCalledTimes(1)
  })

  it('三天前的场次 → 不喊（「已经过了就过了」）', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(3 * 24 * 60)], onReleaseLanded).runOnce()
    expect(onReleaseLanded, '老场次不该触发解读').not.toHaveBeenCalled()
  })

  it('这一拍没有发布 → 不喊', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(60 * 24)], onReleaseLanded).runOnce()
    expect(onReleaseLanded).not.toHaveBeenCalled()
  })
})

describe('桥：晚期绑定、失败不影响播报', () => {
  it('挂了运行器就调它；跑挂了只记一行、不抛', async () => {
    const runner = vi.fn(async () => { throw new Error('boom') })
    setCalendarInterpretationReleaseRunner(runner)
    expect(() => runCalendarInterpretationRelease()).not.toThrow()
    await Promise.resolve().then(() => undefined)
    expect(runner).toHaveBeenCalledTimes(1)
    setCalendarInterpretationReleaseRunner(undefined)
  })

  it('没挂＝没有这条链（播报照跑、不报错）', () => {
    setCalendarInterpretationReleaseRunner(undefined)
    expect(() => runCalendarInterpretationRelease()).not.toThrow()
  })
})

/**
 * ② 补值不触发解读。**行为判据**：补值那条链里没有任何地方会喊这一声。
 *
 * 用源码判据是因为「不触发」本质就是「没有调用点」——如果哪天有人把 `runCalendarInterpretationRelease`
 * 挂进写值路径，这条就会红；而把 `onReleaseLanded` 挂进播报链不会红（两者互不冲突）。
 */
describe('② 补值那条链不喊解读', () => {
  it('值回补 / 手动补采 / 时刻官网补全，三处都没有触发调用', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const root = join(__dirname, '..', 'intelligence', 'macro-calendar')
    for (const file of ['marketCalendarWebBackfill.ts', 'marketCalendarWebBackfillDispatch.ts',
      'marketCalendarManualBackfill.ts', 'marketCalendarWebMetadata.ts', 'marketCalendarWebBackfillPush.ts']) {
      const source = readFileSync(join(root, file), 'utf8')
      expect(source, `${file} 里挂了解读触发：补值会冒出解读`).not.toContain('runCalendarInterpretationRelease')
      expect(source, `${file} 里挂了解读触发`).not.toContain('setCalendarInterpretationReleaseRunner')
    }
  })
})
