import { describe, expect, it, vi } from 'vitest'

import { registerCalendarEventReminderJob } from '@capabilities/event-watch'
import {
  runCalendarInterpretationRelease, setCalendarInterpretationReleaseRunner
} from '@capabilities/event-watch'
import { DEFAULT_CALENDAR_REMINDER_SETTINGS } from '@capabilities/event-watch'
import type { CalendarBroadcastEvent } from '@capabilities/event-watch'

/**
 * **解读的自动触发只跟「发布到点」那条链走**（用户 2026-12-15：
 * 「第一时间拿到最新发布的解读」「已经过了就过了」「解读是解读，补值是补值」）。
 *
 * 三条判据：
 * ① 播报那一拍读到**窗内刚发布的、值已经落库的**场次 → 同一次触发里就把这一下交给解读链
 *    （`runCalendarInterpretationRelease`），不经任何别的定时 tick；
 * ② **值晚到也要再看一眼**（2026-12-15 真机 PPI：13:30 发布、14:00:30 才落值，45 分钟窗内的
 *    下一拍要能再喊一次）——窗仍是那 45 分钟，不扫历史、不放宽；
 * ③ **补值那条链不触发解读**：网上回补写值不会喊这一声（所以也绝不会冒出解读/重推）。
 */
const NOW = '2026-12-15T02:00:00.000Z'

function releasedEvent(minutesAgo: number, actualLanded = true): CalendarBroadcastEvent {
  return {
    eventKey: `observation-${minutesAgo}`, title: 'ISM 服务业', countryName: '美国', countryCode: 'US',
    scheduledAt: new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString(),
    importance: 'high', tier: 1, instantKind: 'start',
    ...(actualLanded ? { actualLanded: true } : {})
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
  it('刚过去 2 分钟、值已落库 → 这一拍喊一次（不经任何别的定时器）', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(2)], onReleaseLanded).runOnce()
    expect(onReleaseLanded, '发布到点没喊解读').toHaveBeenCalledTimes(1)
  })

  it('值晚到：发布 30 分钟、45 分钟窗内才落库 → 这一拍再喊一次（今天 PPI 的处境）', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(30)], onReleaseLanded).runOnce()
    expect(onReleaseLanded, '值晚到的那一场再没被看过一眼').toHaveBeenCalledTimes(1)
  })

  it('发布 30 分钟、值还没落库 → 不喊（没有可解读的事实，喊了也是 candidates:0）', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(30, false)], onReleaseLanded).runOnce()
    expect(onReleaseLanded).not.toHaveBeenCalled()
  })

  it('发布 60 分钟、值已落库但窗已过 → 不喊（「已经过了就过了」）', async () => {
    const onReleaseLanded = vi.fn()
    await reminderJob([releasedEvent(60)], onReleaseLanded).runOnce()
    expect(onReleaseLanded, '窗外老场次被重新捡起来').not.toHaveBeenCalled()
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
    const capabilityRoot = join(__dirname, '..', '..', '..', '..', 'capabilities', 'event-watch', 'macro-calendar')
    const files: ReadonlyArray<readonly [string, string]> = [
      ['marketCalendarWebBackfill.ts', capabilityRoot],
      ['marketCalendarWebBackfillDispatch.ts', root],
      ['marketCalendarManualBackfill.ts', root],
      ['marketCalendarWebMetadata.ts', root],
      ['marketCalendarWebBackfillPush.ts', root]
    ]
    for (const [file, base] of files) {
      const source = readFileSync(join(base, file), 'utf8')
      expect(source, `${file} 里挂了解读触发：补值会冒出解读`).not.toContain('runCalendarInterpretationRelease')
      expect(source, `${file} 里挂了解读触发`).not.toContain('setCalendarInterpretationReleaseRunner')
    }
  })
})
