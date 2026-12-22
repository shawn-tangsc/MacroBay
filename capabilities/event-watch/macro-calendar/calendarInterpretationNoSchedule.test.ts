import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import { wireMacroCalendarEventInterpretation } from '@capabilities/event-watch'

/**
 * **自动解读的定时作业必须真的不存在**（用户 2026-12-15：「我不需要你补生成」「已经过了就过了」）。
 *
 * 这是行为判据、不是源码扫描：装配时给一个会记账的 jobRuntime；哪天有人把「每 10 分钟扫
 * 本月+上月」的作业注册回来，`setSchedule` / `registerHandler` 就会各记一笔 → 红。
 * 半小时内把 11-27~12-10 老场次一条条补出来推手机的，正是那个作业。
 */
const now = '2026-12-15T01:40:00.000Z'

describe('装配：不再注册任何解读定时作业', () => {
  it('wireMacroCalendarEventInterpretation 不注册 handler、也不排 schedule', () => {
    const calendar = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(calendar as never, (sql) => calendar.exec(sql))
    const scheduled: unknown[] = []
    const handlers: string[] = []
    wireMacroCalendarEventInterpretation({
      repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: () => [] } as never,
      database: calendar,
      invoke: (async () => ({ ok: false as const, errorCode: 'timeout',
        trace: { taskId: 't', durationMs: 1 } })) as never,
      now: () => now,
      readLocale: async () => 'zh-CN' as const,
      queryMonth: (() => ({ state: 'available', month: '2026-12', locale: 'zh', asOf: now,
        events: [], sources: [] })) as never,
      createWorkLogWrites: () => ({ interpretationRecorded: () => true }),
      resolveDshRuntime: async () => undefined,
      jobRuntime: {
        registerHandler: (id: string) => { handlers.push(id) },
        setSchedule: (definition: unknown) => { scheduled.push(definition) }
      } as never
    })
    expect(handlers, '又注册了解读补生成的 handler').toEqual([])
    expect(scheduled, '又排了「每 10 分钟扫本月+上月」的作业').toEqual([])
    calendar.close()
  })
})
