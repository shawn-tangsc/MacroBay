import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import {
  calendarEventInterpretationDefinition, registerCalendarEventInterpretationBackfill
} from './calendarEventInterpretationBackfillJob'

/**
 * 高档补生成作业（R36 #34 第二半的「自动」那半）。
 *
 * 2026-12-10 事故之后，候选来自**有效事件读口**（月页/详情同一份）：已发布 + 合并后的实际值 +
 * 高档。判据四组：只挑这三样、已解读不再花调用、一轮有上限、先过滤再截断（不许空转）。
 */
const now = '2026-12-10T03:00:00.000Z'

function event(over: Partial<MarketCalendarEvent> & Pick<MarketCalendarEvent, 'eventNameKey' | 'periodKey'>): MarketCalendarEvent {
  return {
    eventKey: `wire-${over.eventNameKey}-${over.periodKey}`,
    title: over.eventNameKey,
    countryCode: 'US', countryName: '美国', eventType: 'economic-indicator',
    importance: 'high', releaseStatus: 'published',
    scheduledAt: '2026-12-10T13:30:00.000Z',
    consensus: { displayValue: '3.7%' }, providerPrevious: { displayValue: '3.6%' },
    providerActual: { displayValue: '3.7%' },
    source: 'unspecified', sourceObservedAt: now, coverage: 'observed-unverified',
    ...over
  } as MarketCalendarEvent
}

function harness(rows: readonly MarketCalendarEvent[], overrides: Readonly<{
  read?: (input: { eventKey: string }) => { state: string }
  blockedToday?: (input: { eventKey: string }) => boolean
  backfill?: (input: { eventKey: string }, facts?: unknown) => Promise<{ state: string }>
  batchSize?: number
}> = {}) {
  const backfilled: Array<{ eventKey: string; facts: unknown }> = []
  const logs: Array<{ marker: string; candidates: number; generated: number; skipped: number; firstError?: string }> = []
  const monthsRead: string[] = []
  const schedules: unknown[] = []
  const job = registerCalendarEventInterpretationBackfill(
    { registerHandler: () => undefined, setSchedule: (definition) => { schedules.push(definition) } },
    {
      readEffectiveMonth: (input) => { monthsRead.push(input.month); return [...rows] },
      now: () => now, readLocale: async () => 'zh-CN',
      ...(overrides.batchSize === undefined ? {} : { batchSize: overrides.batchSize }),
      log: (line) => { logs.push(line) },
      interpretation: {
        autoRetryBlockedToday: (input) => overrides.blockedToday?.(input) ?? false,
        read: (input) => (overrides.read?.(input) ?? { state: 'absent' }) as never,
        backfill: async (input, facts) => {
          backfilled.push({ eventKey: input.eventKey, facts })
          return (overrides.backfill?.(input, facts) ?? { state: 'ready' }) as never
        }
      }
    }
  )
  return { runOnce: job.runOnce, backfilled, logs, monthsRead, schedules }
}

describe('calendarEventInterpretationBackfill: 只补有效事件里已发布、有实际值的高档', () => {
  it('今天 CPI（published + actual + high）进候选；只有预期的、中低档、还没发布的都不进', async () => {
    const h = harness([
      event({ eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11' }),
      event({ eventNameKey: 'US.CPI.SA.MOM', periodKey: '2026-11' }),
      // 只有预期没有实际值：解读讲不了「这次偏了多少」，不许进候选。
      event({ eventNameKey: 'US.NO_ACTUAL.SA.MOM', periodKey: '2026-11', providerActual: null }),
      event({ eventNameKey: 'US.MEDIUM.SA.MOM', periodKey: '2026-11', importance: 'medium' }),
      event({ eventNameKey: 'US.LOW.SA.MOM', periodKey: '2026-11', importance: 'low' }),
      event({ eventNameKey: 'US.SCHEDULED.SA.MOM', periodKey: '2026-11', releaseStatus: 'scheduled' })
    ])
    await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual([
      'US.CPI.NSA.YOY.RELEASE.2026-M11', 'US.CPI.SA.MOM.RELEASE.2026-M11'
    ])
    for (const entry of h.backfilled) {
      expect(entry.facts).toMatchObject({ actual: '3.7%', metricKey: expect.any(String), periodKey: expect.stringContaining('M') })
    }
  })

  it('已经有解读的不再花调用（先过滤再截断：前三条 ready，第四条仍会被生成）', async () => {
    const ready = new Set(['US.A.RELEASE.1', 'US.B.RELEASE.1', 'US.C.RELEASE.1'])
    const h = harness([
      event({ eventNameKey: 'US.C', periodKey: '1', scheduledAt: '2026-12-09T13:30:00.000Z' }),
      event({ eventNameKey: 'US.B', periodKey: '1', scheduledAt: '2026-12-08T13:30:00.000Z' }),
      event({ eventNameKey: 'US.A', periodKey: '1', scheduledAt: '2026-12-07T13:30:00.000Z' }),
      event({ eventNameKey: 'US.D', periodKey: '1', scheduledAt: '2026-12-06T13:30:00.000Z' })
    ], { read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }), batchSize: 3 })
    const report = await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.D.RELEASE.1'])
    expect(report).toEqual({ candidates: 4, generated: 1, skipped: 3 })
  })

  it('B 月度不再被 40 条藏住：第 45 条的新发布仍被选中（两个月都读）', async () => {
    const rows = Array.from({ length: 44 }, (_, index) => event({
      eventNameKey: `US.OLD_${String(index).padStart(2, '0')}`, periodKey: '2026-11',
      scheduledAt: '2026-11-01T13:30:00.000Z'
    }))
    rows.push(event({ eventNameKey: 'US.CPI.SA.MOM', periodKey: '2026-11' }))
    const ready = new Set(rows.slice(0, 44).map((row) => `${row.eventNameKey}.RELEASE.${row.periodKey!.replace('2026-11', '2026-M11')}`))
    const h = harness(rows, { read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }), batchSize: 3 })
    await h.runOnce()
    expect(h.monthsRead).toEqual(['2026-11', '2026-12'])
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.CPI.SA.MOM.RELEASE.2026-M11'])
  })

  it('C 每轮一行日志：candidates / generated / skipped；一轮最多 batchSize 条', async () => {
    const h = harness([
      event({ eventNameKey: 'US.A', periodKey: '1' }),
      event({ eventNameKey: 'US.B', periodKey: '1' }),
      event({ eventNameKey: 'US.C', periodKey: '1' })
    ], { batchSize: 2 })
    const report = await h.runOnce()
    expect(h.backfilled).toHaveLength(2)
    expect(report).toEqual({ candidates: 3, generated: 2, skipped: 0 })
    expect(h.logs).toEqual([{ marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL', candidates: 3, generated: 2, skipped: 0 }])
  })

  it('定义本身没变：每 10 分钟一拍、只写本产品', () => {
    expect(calendarEventInterpretationDefinition()).toMatchObject({
      id: 'market-intelligence.calendar-event-interpretation', productId: 'market-intelligence'
    })
  })
})

/**
 * 异常不许被静默吞掉（2026-12-10 真机）：三个候选在进模型前抛错，日志只有
 * `candidates:48, generated:0, skipped:3`，没有任何线索。现在第一条错误必须带 eventKey。
 */
describe('补生成：异常留证、且一条出错不拖累其它候选', () => {
  it('一条候选抛错 → 日志 firstError 带事件键与错误消息；同轮其它候选照常生成', async () => {
    const h = harness([
      event({ eventNameKey: 'US.BAD.SA.MOM', periodKey: '2026-11', scheduledAt: '2026-12-09T13:30:00.000Z' }),
      event({ eventNameKey: 'US.GOOD.SA.MOM', periodKey: '2026-11', scheduledAt: '2026-12-10T13:30:00.000Z' })
    ], {
      backfill: async (input) => {
        if (input.eventKey.startsWith('US.BAD')) throw new TypeError('boom-envelope')
        return { state: 'ready' }
      }
    })
    const report = await h.runOnce()
    expect(report).toMatchObject({ candidates: 2, generated: 1, skipped: 1 })
    const line = h.logs[0]!
    expect(line.firstError).toContain('US.BAD.SA.MOM.RELEASE.2026-M11')
    expect(line.firstError).toContain('boom-envelope')
    // 坏的那条没影响好的那条（最近发布优先：12-10 的 GOOD 排在 12-09 的 BAD 前面）。
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual([
      'US.GOOD.SA.MOM.RELEASE.2026-M11', 'US.BAD.SA.MOM.RELEASE.2026-M11'
    ])
  })
})

/**
 * 排序：最近发布优先（2026-12-11 改）。真库形状：11 月一堆已发布旧行 + 今天 12-10 的 CPI。
 * 以前升序、每轮 3 条，CPI 要排 16 轮（约 2.6 小时）才轮到——读者今天想看的正是这几条。
 */
describe('批次名额：今天已失败的行不许白吃名额', () => {
  it('3 条今天已失败 + 1 条今天没试过 → 那条没试过的被选中', async () => {
    const failedToday = new Set(['US.A.RELEASE.1', 'US.B.RELEASE.1', 'US.C.RELEASE.1'])
    const h = harness([
      event({ eventNameKey: 'US.A', periodKey: '1', scheduledAt: '2026-12-10T13:30:00.000Z' }),
      event({ eventNameKey: 'US.B', periodKey: '1', scheduledAt: '2026-12-09T13:30:00.000Z' }),
      event({ eventNameKey: 'US.C', periodKey: '1', scheduledAt: '2026-12-08T13:30:00.000Z' }),
      event({ eventNameKey: 'US.D', periodKey: '1', scheduledAt: '2026-12-07T13:30:00.000Z' })
    ], {
      read: (input) => ({ state: 'failed' }),
      blockedToday: (input) => failedToday.has(input.eventKey),
      batchSize: 3
    })
    const report = await h.runOnce()
    // 三条已失败的不进批次（只算 skipped），名额留给 D。
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.D.RELEASE.1'])
    expect(report).toEqual({ candidates: 4, generated: 1, skipped: 3 })
  })
})

describe('候选排序：最近发布优先', () => {
  it('48 个候选里，今天 CPI 的两条必须进这一轮的前 3 条', async () => {
    const rows = Array.from({ length: 46 }, (_, index) => event({
      eventNameKey: `US.OLD_${String(index).padStart(2, '0')}`, periodKey: '2026-10',
      scheduledAt: '2026-11-02T13:30:00.000Z'
    }))
    rows.push(event({ eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', scheduledAt: '2026-12-10T13:30:00.000Z' }))
    rows.push(event({ eventNameKey: 'US.CPI.SA.MOM', periodKey: '2026-11', scheduledAt: '2026-12-10T13:30:00.000Z' }))
    const h = harness(rows, { batchSize: 3 })
    const report = await h.runOnce()
    expect(report.candidates).toBe(48)
    // 前 3 条 = 今天两条 CPI + 最近的一条旧行（12-10 同日按事件键定序）。
    expect(h.backfilled.slice(0, 3).map((entry) => entry.eventKey)).toEqual([
      'US.CPI.NSA.YOY.RELEASE.2026-M11', 'US.CPI.SA.MOM.RELEASE.2026-M11', 'US.OLD_00.RELEASE.2026-M10'
    ])
  })

  it('同一发布日按事件键升序定序（稳定，不抖）', async () => {
    const h = harness([
      event({ eventNameKey: 'US.B', periodKey: '2026-11' }),
      event({ eventNameKey: 'US.A', periodKey: '2026-11' })
    ], { batchSize: 1 })
    await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.A.RELEASE.2026-M11'])
  })
})
