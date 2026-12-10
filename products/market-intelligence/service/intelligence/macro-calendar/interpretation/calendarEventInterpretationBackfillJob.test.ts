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
  backfill?: (input: { eventKey: string }, facts?: unknown) => Promise<{ state: string }>
  batchSize?: number
}> = {}) {
  const backfilled: Array<{ eventKey: string; facts: unknown }> = []
  const logs: Array<{ marker: string; candidates: number; generated: number; skipped: number }> = []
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
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.CPI.NSA.YOY.2026-11', 'US.CPI.SA.MOM.2026-11'])
    for (const entry of h.backfilled) {
      expect(entry.facts).toMatchObject({ actual: '3.7%' })
    }
  })

  it('已经有解读的不再花调用（先过滤再截断：前三条 ready，第四条仍会被生成）', async () => {
    const ready = new Set(['US.A.1', 'US.B.1', 'US.C.1'])
    const h = harness([
      event({ eventNameKey: 'US.C', periodKey: '1', scheduledAt: '2026-12-09T13:30:00.000Z' }),
      event({ eventNameKey: 'US.B', periodKey: '1', scheduledAt: '2026-12-08T13:30:00.000Z' }),
      event({ eventNameKey: 'US.A', periodKey: '1', scheduledAt: '2026-12-07T13:30:00.000Z' }),
      event({ eventNameKey: 'US.D', periodKey: '1', scheduledAt: '2026-12-06T13:30:00.000Z' })
    ], { read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }), batchSize: 3 })
    const report = await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.D.1'])
    expect(report).toEqual({ candidates: 4, generated: 1, skipped: 3 })
  })

  it('B 月度不再被 40 条藏住：第 45 条的新发布仍被选中（两个月都读）', async () => {
    const rows = Array.from({ length: 44 }, (_, index) => event({
      eventNameKey: `US.OLD_${String(index).padStart(2, '0')}`, periodKey: '2026-11',
      scheduledAt: '2026-11-01T13:30:00.000Z'
    }))
    rows.push(event({ eventNameKey: 'US.CPI.SA.MOM', periodKey: '2026-11' }))
    const ready = new Set(rows.slice(0, 44).map((row) => `${row.eventNameKey}.${row.periodKey}`))
    const h = harness(rows, { read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }), batchSize: 3 })
    await h.runOnce()
    expect(h.monthsRead).toEqual(['2026-11', '2026-12'])
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.CPI.SA.MOM.2026-11'])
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
