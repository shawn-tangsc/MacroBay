import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createZodiacHall, createZodiacHallWriter, eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { recordWebBackfillHallEntry } from '@capabilities/event-watch'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

/**
 * **丑牛的上网取证进殿**（用户 2026-12-10：「它的动作都记录了吗、能被十二生肖殿获取显示吗」）。
 *
 * 殿页面读的是工作日志（与播报、分析运行同一条 feed），所以「补共识 / 补时刻 / 补官网」
 * 也要各写一行，actor 是丑牛：一次尝试一行，同一次尝试重复补记不追加，重试另起一行。
 * 事件类型单独一档 `web-backfill`，标题另有中英文案（挂在丑牛那份 titleKeys 下）。
 */
const openDatabase = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  createWorkLogStoreCore(database)
  return database
}

describe('W7：丑牛上网取证写进工作日志（殿上能看到）', () => {
  it('成功的补时刻：一行、丑牛、事件类型是 web-backfill、标题走它自己那一份文案', () => {
    const database = openDatabase()
    const write = eventWatchWorkLogWritePoints
    expect(write.webBackfillRecorded({ action: 'release-time', objectKey: 'US|US.FOMC.2026-12-09|x|y',
      occurredAt: '2026-12-09T12:00:00.000Z', state: 'done', domain: 'www.federalreserve.gov' })).toBe(true)

    const rows = database.prepare(`select actor_key, event_kind, status, title_key, work_key, occurred_at
      from agent_hall_work_log`).all() as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor_key: 'zodiac-ox', event_kind: 'work', status: 'succeeded',
      title_key: 'pages.intelligence.portal.dashboard.workLog.title.ox.webBackfill',
      work_key: 'web-backfill:release-time:US|US.FOMC.2026-12-09|x|y' })
    database.close()
  })

  it('没补到值：也有一行，但状态是 skipped（数据还缺不是失败）', () => {
    const database = openDatabase()
    const write = eventWatchWorkLogWritePoints
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-09T12:30:00.000Z', state: 'skipped', reasonCode: 'not-found' })
    const row = database.prepare(`select status, detail_ref_json from agent_hall_work_log`).get() as
      { status: string; detail_ref_json: string }
    expect(row.status).toBe('skipped')
    expect(JSON.parse(row.detail_ref_json)).toMatchObject({ reasonCode: 'not-found' })
    database.close()
  })

  it('真出错才记失败', () => {
    const database = openDatabase()
    const write = eventWatchWorkLogWritePoints
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-09T12:30:00.000Z', state: 'failed', reasonCode: 'source-error' })
    const row = database.prepare(`select status from agent_hall_work_log`).get() as { status: string }
    expect(row.status).toBe('failed')
    database.close()
  })

  it('同一次尝试重复补记：只写一次；重试（另一个时刻）才多一行', () => {
    const database = openDatabase()
    const write = eventWatchWorkLogWritePoints
    const entry = { action: 'release-time' as const, objectKey: 'k', occurredAt: '2026-12-09T12:00:00.000Z',
      state: 'done' as const }
    expect(write.webBackfillRecorded(entry)).toBe(true)
    expect(write.webBackfillRecorded(entry), '同一次尝试补记两次只留一行').toBe(false)
    expect(write.webBackfillRecorded({ ...entry, occurredAt: '2026-12-09T13:00:00.000Z' })).toBe(true)
    const rows = database.prepare(`select revision from agent_hall_work_log order by revision`).all() as Array<{ revision: number }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2])
    database.close()
  })

  it('失败行不再写「值在群里」（用户 2026-12-12 不建群了），原因码与 detailRef 契约不动', () => {
    const database = openDatabase()
    const write = eventWatchWorkLogWritePoints
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-11T01:00:00.000Z', state: 'failed', reasonCode: 'not-found',
      groupName: '取证·CPI 年率' })
    const row = database.prepare(`select payload_json, detail_ref_json from agent_hall_work_log`).get() as
      { payload_json: string; detail_ref_json: string }
    // 摘要现在先说「补的是什么 · 哪一期」（2026-12-15：没有这一句，失败行与「没试过」长得一样）；
    // 群那条线仍然关着，摘要里一个字都不许提群。
    expect(JSON.parse(row.payload_json)).toEqual({ summary: '网上共识 · 2026-11 期' })
    expect(JSON.parse(row.detail_ref_json)).toEqual({ action: 'consensus',
      objectKey: 'US|US.CPI.NSA.YOY|2026-11', reasonCode: 'not-found' })
    database.close()
  })

  it('补到值那一行写「值已写入，来自 <域名>」＋推送结论（不写群名）', () => {
    const database = openDatabase()
    const write = eventWatchWorkLogWritePoints
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-11T01:00:00.000Z', state: 'done', domain: 'bea.gov',
      groupName: '取证·CPI 年率', measure: 'actual', value: '3.7%',
      push: { state: 'submitted', reason: '一级指标、读者没有预期、刚补到 3.7%' } })
    const row = database.prepare(`select payload_json from agent_hall_work_log`).get() as { payload_json: string }
    expect(JSON.parse(row.payload_json)).toEqual({
      // 值本身现在直接上殿（用户 2026-12-15：「我补了什么时间的什么事件的什么值」）：
      // 测度词（闭集）＋原串值，再跟来源域名。
      summary: '网上共识 · 2026-11 期 · 实际 3.7% · 来自 bea.gov · 已推手机 · 一级指标、读者没有预期、刚补到 3.7%' })
    database.close()
  })

  it('殿索引也能显示这一类：同一次尝试一行、重试另起一行', () => {
    const database = openDatabase()
    const index = createZodiacHall(database)
    const writer = createZodiacHallWriter(database, () => undefined)
    recordWebBackfillHallEntry({ writer, action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      attemptedAt: '2026-12-09T12:30:00.000Z', outcome: { state: 'failed', reasonCode: 'not-found' },
      detailTable: 'mi_calendar_web_backfill', detailId: 'US|US.CPI.NSA.YOY|2026-11' })
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(1)
    database.close()
  })
})
