import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { createMacroCalendarInterpretationService } from './macroCalendarEventInterpretationService'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'

const now = '2026-12-13T02:00:00.000Z'

/**
 * **只有事件键（UUID）时按标准表反查**（2026-12-13 真机）。
 *
 * 真机现象：点「未生成」的按钮没有任何反应，日志里只有一行
 * `MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED {eventKey:"d28e7739-…", reason:"event-unresolved"}`。
 * 真因不是「没记日志」，是 `revisionLookupKeyOf` 在只有 UUID、没有值时把 UUID 当 revision 键去查，
 * 查不到就直接早退。现在反查口给出这一条的事实，走的是**同一条**生成链（同一个 generate / onReady）。
 */
describe('只有 UUID：按标准表反查出事实再生成', () => {
  const realUuid = 'd28e7739-bd56-45b8-9e87-3fcba5903141'

  it('反查得到 → 真跑一次模型、走同一处 onReady；一次点击只反查一次', async () => {
    const database = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
    const generate = vi.fn(async (_input: unknown) => ({ state: 'ready' as const, text: '美国 11 月核心 CPI 同比 2.9%。',
      generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'], cached: false }))
    const onReady = vi.fn()
    const readFacts = vi.fn(() => ({
      actual: '2.9%', previous: '2.6%', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-M11',
      importance: 'high' as const, country: 'US'
    }))
    const service = createMacroCalendarInterpretationService({
      // revisions 里没有这一条（真库 CPI 就是）：能生成全靠反查出来的事实。
      repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: [] } as never,
      database, now: () => now, generator: { generate } as never, onReady, readFacts
    })
    const view = await service.request({ eventKey: realUuid, locale: 'zh-CN' })
    expect(view.state).toBe('ready')
    const input = generate.mock.calls[0]![0] as { values: { actual?: string }; trigger: string }
    expect(input.values.actual).toBe('2.9%')
    expect(input.trigger).toBe('request')
    expect(onReady, '出稿仍由同一处 onReady 通知（殿行/推送/delivered）').toHaveBeenCalledTimes(1)
    expect((onReady.mock.calls[0]![0] as { eventKey: string }).eventKey).toBe(realUuid)
    expect(readFacts, '一次点击只反查一次').toHaveBeenCalledTimes(1)
    database.close()
  })

  it('反查不到 → failureCode=event-unresolved，并只记一行日志', async () => {
    const log = vi.fn()
    const generate = vi.fn()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now, generator: { generate } as never, log,
      readFacts: () => undefined
    })
    expect(await service.request({ eventKey: realUuid, locale: 'zh-CN' }))
      .toEqual({ state: 'absent', failureCode: 'event-unresolved' })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED',
      expect.objectContaining({ eventKey: realUuid, reason: 'event-unresolved' }))
    expect(generate).not.toHaveBeenCalled()
  })

  it('反查到但还没有实际值 → no-actual，不跑模型（别把「等发布」说成「解析不出」）', async () => {
    const log = vi.fn()
    const generate = vi.fn()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now, generator: { generate } as never, log,
      readFacts: () => ({ actual: '   ', consensus: '2.9%', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-M11' })
    })
    expect(await service.request({ eventKey: realUuid, locale: 'zh-CN' }))
      .toEqual({ state: 'absent', failureCode: 'no-actual' })
    expect(generate).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED',
      expect.objectContaining({ reason: 'no-actual' }))
  })

  it('补生成自带事实时不走反查（那一路每 10 分钟一轮，不能多扫一次全表）', async () => {
    const readFacts = vi.fn()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now, readFacts,
      generator: { generate: vi.fn(async () => ({ state: 'ready' as const, text: 't', generatedAt: now,
        snapshotHash: 'h', evidenceScope: ['event'], cached: false })) } as never
    })
    await service.backfill({ eventKey: realUuid, locale: 'zh-CN' },
      { actual: '2.9%', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-M11' })
    expect(readFacts).not.toHaveBeenCalled()
  })
})
