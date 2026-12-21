import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { runCalendarStartupStep } from '@capabilities/event-watch'

/**
 * **一步失败不许把后面的步骤一起带停**（2026-12-15 真库）。
 *
 * 启动链那十来步原来全包在同一个 try 里：跨源合并撞主键，后面七步一条都不跑，
 * 而异常被同一句「官方历史回放失败（已忽略）」吞掉——日志既说不清哪一步、也看不出后面没跑过。
 */
describe('启动链单步兜错', () => {
  it('一步抛错：记一行带步骤名的话，后面的步骤照跑', () => {
    const messages: string[] = []
    const ran: string[] = []
    const report = (message: string): void => { messages.push(message) }

    const first = runCalendarStartupStep('跨源合并', () => {
      ran.push('跨源合并')
      throw new Error('UNIQUE constraint failed: mi_calendar_events.country_code')
    }, report)
    const second = runCalendarStartupStep('期次归一（按形状）', () => {
      ran.push('期次归一（按形状）')
      return 7
    }, report)

    expect(first).toBeUndefined()
    expect(second).toBe(7)
    // 后一步真的跑了，且两步的后一步都有自己的结果。
    expect(ran).toEqual(['跨源合并', '期次归一（按形状）'])
    expect(messages).toHaveLength(1)
    // 日志必须说出**哪一步**失败了、失败原文是什么：只有一句「回放失败」就没法定位。
    expect(messages[0]).toContain('跨源合并')
    expect(messages[0]).toContain('UNIQUE constraint failed')
  })

  /**
   * **守卫落在使用处**：断言的是启动链那几步**真的被 `step(...)` 包着**，不是「文件里出现过这个词」
   * （`toContain(名字)` 会被 import 行满足）。任一调用点退回裸调用，这条守卫就红。
   */
  it('启动链每一步都包在 step(...) 里，没有裸调用', () => {
    const wiring = readFileSync(
      resolve(process.cwd(), 'capabilities/event-watch/macro-calendar/calendarStartupMigration.ts'), 'utf8')
    for (const label of ['官方历史回放', '跨源合并', '事件国家修正', '同源中英合并', '事件类型回填',
      '期次归一（按身份）', '期次归一（按形状）', '国家码归一']) {
      expect(wiring).toContain(`step('${label}'`)
    }
    // 全仓唯一的裸调用只允许出现在 `step(` 里面：直接 `= mergeCrossSourceCalendarRows(database)` 就红。
    expect(wiring).not.toMatch(/=\s*(mergeCrossSourceCalendarRows|fixCalendarEventCountries|mergeSameSourceNameRows|normalizeSourcePeriodsByShape|normalizeCalendarCountryCodes|ensureOfficialHistoryReplayed)\(database\)/)
  })
})
