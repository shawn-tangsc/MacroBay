import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { createCalendarBroadcastLog, eventWatchWorkLogWritePoints, wireCalendarBroadcastWorkLog } from '@capabilities/event-watch'

import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})


/**
 * **同一批播报在殿里恰好一行**（用户 2026-12-11，真库出现一条正常 + 一条空 `{}`）。
 *
 * 两个写点都在这里断言，因为它们必须落在同一个 `work_key` 上：
 * 1. 实时那一跳：`record()` → `onRecorded` → `broadcastSaved`；
 * 2. 启动对账：`backfill()` 只补殿上缺的，不重复补。
 *
 * 红证：把 `calendarBroadcastWorkLogWiring.ts` 里对账的 `row.batchId` 改回 `row.id`
 * （记录表的 id 带 `:delivered` 状态尾巴）→ 第一批落库后就多出一行空 `{}`，本文件 1 条红。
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
  createWorkLogStoreCore(analysis)
  const workLogWrites = eventWatchWorkLogWritePoints
  return { analysis, calendar, workLogWrites }
}

const hallRows = (analysis: DatabaseSync): ReadonlyArray<Record<string, unknown>> =>
  analysis.prepare("select work_key, title_params_json, payload_json from agent_hall_work_log where work_key like 'broadcast:%' order by work_key")
    .all() as unknown as ReadonlyArray<Record<string, unknown>>

describe('同一批播报：殿里恰好一行', () => {
  it('落库 + 投递成功 → 一行，且带对象/期次/发布日/摘要', () => {
    const { analysis, calendar, workLogWrites } = setup()
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    wired.log.record(batch())

    const rows = hallRows(analysis)
    expect(rows).toHaveLength(1)
    expect(JSON.parse(String(rows[0]!.title_params_json))).toMatchObject({
      trigger: 'calendar-broadcast', object: '核心 PPI 年率 + 核心 PPI 月率', period: '2026-11 期', releasedOn: '12-15 发布'
    })
    expect(JSON.parse(String(rows[0]!.payload_json))).toMatchObject({ summary: '预期 5.0% · 待公布' })
    analysis.close(); calendar.close()
  })

  it('启动对账再跑两次也不加行（批 id 不许带 `:delivered` 状态尾巴）', () => {
    const { analysis, calendar, workLogWrites } = setup()
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    wired.log.record(batch())
    expect(wired.backfill()).toBe(0)
    expect(wired.backfill()).toBe(0)
    expect(hallRows(analysis)).toHaveLength(1)
    analysis.close(); calendar.close()
  })

  it('实时那一跳没落（殿上缺）→ 对账补一行，对象仍是纯指标名', () => {
    const { analysis, calendar, workLogWrites } = setup()
    // 先只写日历库（onRecorded 没接上），模拟「播报在、殿上缺」。
    createCalendarBroadcastLog(calendar).record(batch())
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    expect(wired.backfill()).toBe(1)
    const rows = hallRows(analysis)
    expect(rows).toHaveLength(1)
    // 期次与预期按设计只在播报那一刻给（不进日志表），补记那一行不重新编这两个值；
    // 对象名要能跨进程读到，所以纯名字跟着日志行落库。
    expect(JSON.parse(String(rows[0]!.title_params_json))).toMatchObject({ object: '核心 PPI 年率 + 核心 PPI 月率' })
    analysis.close(); calendar.close()
  })

  it('失败那一行也只有一个并带失败码；对账不另起一行', () => {
    const { analysis, calendar, workLogWrites } = setup()
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites })
    wired.log.record(batch({ submit: { state: 'failed', failureCode: 'push-not-attempted' } }))
    expect(wired.backfill()).toBe(0)
    const rows = hallRows(analysis)
    expect(rows).toHaveLength(1)
    expect(JSON.parse(String(rows[0]!.payload_json))).toMatchObject({ summary: '预期 5.0% · 待公布' })
    analysis.close(); calendar.close()
  })
})
