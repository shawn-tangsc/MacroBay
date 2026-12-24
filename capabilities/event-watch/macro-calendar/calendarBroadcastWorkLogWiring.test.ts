import { DatabaseSync } from 'node:sqlite'

import { beforeEach, describe, expect, it } from 'vitest'

import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createCalendarBroadcastLog, eventWatchWorkLogWritePoints, wireCalendarBroadcastWorkLog } from '@capabilities/event-watch'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key, params) =>
    key.endsWith('.calendarBroadcast') ? `日历播报 · ${String(params?.object ?? '')}` : key,
  product: (_language, key, params) =>
    key.endsWith('.hall.stream.line') ? `${String(params?.title ?? '')} · ${String(params?.result ?? '')}`
      : key.endsWith('.status.succeeded') ? '已完成' : key.endsWith('.status.failed') ? '失败' : key
})

/**
 * **日历播报只进 ZSH 流水，不进殿的工作记录/任务列表**（用户 2026-12-25：播报不经过 AI）。
 *
 * 播报本身仍先落 `mi_calendar_broadcast_log`；实时那一跳只往 ZSH 流水写一行，
 * 启动对账不再把历史行灌进工作记录或流水。
 */
const batch = (overrides: Partial<Parameters<ReturnType<typeof createCalendarBroadcastLog>['record']>[0]> = {}) => ({
  id: 'auto:calendar-broadcast:US:2026-12-15T13:30:00.000Z:1440',
  trigger: 'auto' as const,
  slot: '24h' as const,
  scheduledAt: '2026-12-15T13:30:00.000Z',
  countryCode: 'US',
  items: ['核心 PPI 年率 · 美国', '核心 PPI 月率 · 美国'],
  objectNames: ['核心 PPI 年率', '核心 PPI 月率'],
  summary: '核心 PPI 年率 · 美国 · 核心 PPI 月率 · 美国',
  workLogFacts: { periodKey: '2026-11', consensus: '5.0%' },
  itemKeys: ['us.core_ppi.yoy|2026-11', 'us.core_ppi.mom|2026-11'],
  submit: { state: 'delivered' as const },
  submittedAt: '2026-12-11T11:22:15.780Z',
  ...overrides
})

function setup() {
  const analysis = new DatabaseSync(':memory:')
  const calendar = new DatabaseSync(':memory:')
  return { analysis, calendar, workLogWrites: eventWatchWorkLogWritePoints }
}

const hallRows = (analysis: DatabaseSync): ReadonlyArray<Record<string, unknown>> =>
  analysis.prepare("select work_key from agent_hall_work_log where work_key like 'broadcast:%'").all() as unknown as ReadonlyArray<Record<string, unknown>>

beforeEach(() => { resetHallStreamForTests() })

describe('日历播报只进 ZSH 流水', () => {
  it('落库 + 投递成功 → ZSH 一行、殿里 0 行，且标题带对象', () => {
    const { analysis, calendar, workLogWrites } = setup()
    createBroadcastAnalysisTables(analysis)
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    wired.log.record(batch())

    expect(hallRows(analysis)).toHaveLength(0)
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ actorKey: 'zodiac-ox' })
    expect(lines[0]!.text).toContain('核心 PPI 年率 + 核心 PPI 月率')
    expect(lines[0]!.text).toContain('已完成')
    analysis.close(); calendar.close()
  })

  it('失败那一行也只进 ZSH 并带失败词', () => {
    const { analysis, calendar, workLogWrites } = setup()
    createBroadcastAnalysisTables(analysis)
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    wired.log.record(batch({ submit: { state: 'failed', failureCode: 'push-not-attempted' } }))

    expect(hallRows(analysis)).toHaveLength(0)
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]!.text).toContain('失败')
    expect(lines[0]!.parts?.some((part) => part.kind === 'failure')).toBe(true)
    analysis.close(); calendar.close()
  })

  it('启动对账不再补历史播报进工作记录或 ZSH 流水', () => {
    const { analysis, calendar, workLogWrites } = setup()
    createBroadcastAnalysisTables(analysis)
    createCalendarBroadcastLog(calendar).record(batch())
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    expect(wired.backfill()).toBe(0)
    expect(readHallLines()).toHaveLength(0)
    expect(hallRows(analysis)).toHaveLength(0)
    analysis.close(); calendar.close()
  })
})

function createBroadcastAnalysisTables(database: DatabaseSync): void {
  database.exec('create table if not exists agent_hall_work_log (work_key text, title_params_json text, payload_json text)')
}
