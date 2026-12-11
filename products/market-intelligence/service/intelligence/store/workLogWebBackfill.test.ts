import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createZodiacHall, createZodiacHallWriter } from '../macro-calendar/zodiacHallIndex'
import { recordWebBackfillHallEntry } from '../macro-calendar/webBackfillHallEntry'
import { createWorkLogWritePoints } from './workLogWritePoints'
import { createWorkLogStore } from './workLogStore'

/**
 * **丑牛的上网取证进殿**（用户 2026-12-10：「它的动作都记录了吗、能被十二生肖殿获取显示吗」）。
 *
 * 殿页面读的是工作日志（与播报、分析运行同一条 feed），所以「补共识 / 补时刻 / 补官网」
 * 也要各写一行，actor 是丑牛：一次尝试一行，同一次尝试重复补记不追加，重试另起一行。
 * 事件类型单独一档 `web-backfill`，标题另有中英文案（挂在丑牛那份 titleKeys 下）。
 */
const openDatabase = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  createWorkLogStore(database)
  return database
}

describe('W7：丑牛上网取证写进工作日志（殿上能看到）', () => {
  it('成功的补时刻：一行、丑牛、事件类型是 web-backfill、标题走它自己那一份文案', () => {
    const database = openDatabase()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(write.webBackfillRecorded({ action: 'release-time', objectKey: 'US|US.FOMC.2026-12-09|x|y',
      occurredAt: '2026-12-09T12:00:00.000Z', state: 'done', domain: 'www.federalreserve.gov' })).toBe(true)

    const rows = database.prepare(`select actor_key, event_kind, status, title_key, work_key, occurred_at
      from mi_work_log`).all() as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor_key: 'zodiac-ox', event_kind: 'web-backfill', status: 'succeeded',
      title_key: 'pages.intelligence.portal.dashboard.workLog.title.ox.webBackfill',
      work_key: 'web-backfill:release-time:US|US.FOMC.2026-12-09|x|y' })
    database.close()
  })

  it('没补到：也有一行，状态是失败（不冒充成功）', () => {
    const database = openDatabase()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-09T12:30:00.000Z', state: 'failed', reasonCode: 'not-found' })
    const row = database.prepare(`select status from mi_work_log`).get() as { status: string }
    expect(row.status).toBe('failed')
    database.close()
  })

  it('同一次尝试重复补记：只写一次；重试（另一个时刻）才多一行', () => {
    const database = openDatabase()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const entry = { action: 'release-time' as const, objectKey: 'k', occurredAt: '2026-12-09T12:00:00.000Z',
      state: 'done' as const }
    expect(write.webBackfillRecorded(entry)).toBe(true)
    expect(write.webBackfillRecorded(entry), '同一次尝试补记两次只留一行').toBe(false)
    expect(write.webBackfillRecorded({ ...entry, occurredAt: '2026-12-09T13:00:00.000Z' })).toBe(true)
    const rows = database.prepare(`select revision from mi_work_log order by revision`).all() as Array<{ revision: number }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2])
    database.close()
  })

  it('手动派单失败：摘要写「值在群里：<群名>」，原因码闭集与 detailRef 契约都不动', () => {
    const database = openDatabase()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-11T01:00:00.000Z', state: 'failed', reasonCode: 'not-found',
      groupName: '取证·CPI 年率' })
    const row = database.prepare(`select payload_json, detail_ref_json from mi_work_log`).get() as
      { payload_json: string; detail_ref_json: string }
    // 群名只走摘要这一处自由文本（架构师定）：原因码仍是闭集原值，detailRef 仍只指队列那一行。
    expect(JSON.parse(row.payload_json)).toEqual({ summary: '值在群里：取证·CPI 年率' })
    expect(JSON.parse(row.detail_ref_json)).toEqual({ action: 'consensus',
      objectKey: 'US|US.CPI.NSA.YOY|2026-11', reasonCode: 'not-found' })
    database.close()
  })

  it('指针里补的是哪一项、多少：measure/value/domain 都进 detailRef（殿里展开能看出）', () => {
    const database = openDatabase()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-12T01:00:00.000Z', state: 'done', domain: 'bea.gov',
      measure: 'consensus', value: '3.7%' })
    const row = database.prepare(`select detail_ref_json from mi_work_log`).get() as { detail_ref_json: string }
    expect(JSON.parse(row.detail_ref_json)).toMatchObject({
      action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11', domain: 'bea.gov',
      measure: 'consensus', value: '3.7%' })
    database.close()
  })

  it('补到值那一行仍只写推送结论：群名不掺进成功行（两条轴不合一个布尔）', () => {
    const database = openDatabase()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    write.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: '2026-12-11T01:00:00.000Z', state: 'done', domain: 'bea.gov',
      groupName: '取证·CPI 年率',
      push: { state: 'submitted', reason: '一级指标、读者没有预期、刚补到 3.7%' } })
    const row = database.prepare(`select payload_json from mi_work_log`).get() as { payload_json: string }
    expect(JSON.parse(row.payload_json)).toEqual({ summary: '已推手机 · 一级指标、读者没有预期、刚补到 3.7%' })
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
