import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'
import { createCalendarBroadcastLog } from './calendarBroadcastLog'
import { calendarBroadcastWorkLogContentOf } from './calendarBroadcastWorkLogContent'

/**
 * 播报行不许是空 `{}`（用户 2026-12-11，殿上只有打卡没有内容）。
 * 参数由播报那侧生成（`calendarBroadcastWorkLogContentOf`），写点只负责落库、不新开写口。
 */
describe('W5 播报行：对象与摘要落进 title_params/payload', () => {
  it('给了参数 → 库里不再是空 {}，且期次与发布日各占一个参数', () => {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(write.broadcastSaved({
      batchId: 'auto:1', occurredAt: '2026-12-11T07:49:34.000Z',
      titleParams: { trigger: 'calendar-broadcast', object: 'CPI 年率', period: '2026-11 期', releasedOn: '12-10 发布' },
      payload: { summary: '预期 3.7% · 待公布' }
    })).toBe(true)
    const row = database.prepare('select title_params_json, payload_json from mi_work_log').get() as
      { title_params_json: string; payload_json: string }
    expect(row.title_params_json).not.toBe('{}')
    expect(JSON.parse(row.title_params_json)).toMatchObject({
      trigger: 'calendar-broadcast', object: 'CPI 年率', period: '2026-11 期', releasedOn: '12-10 发布'
    })
    expect(JSON.parse(row.payload_json)).toMatchObject({ summary: '预期 3.7% · 待公布' })
    database.close()
  })

  /**
   * **记录行的期次与预期要能到内容模块**（2026-12-11 补）：之前调用点只传事件名与发布时刻，
   * 于是 `period` 永远空、摘要永远是「机构预期未取到」。判据：有预期时摘要写得出「预期 X · 待公布」。
   * 红证：把 `calendarReadings` 里那两行透传去掉 → 摘要退回「机构预期未取到」。
   */
  it('记录行带着期次与预期 → 摘要写「预期 X · 待公布」，期次单独一个参数', () => {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const calendar = new DatabaseSync(':memory:')
    const log = createCalendarBroadcastLog(calendar, (row) => {
      const content = calendarBroadcastWorkLogContentOf({
        ...(row.itemKeys?.[0] === undefined ? {} : { eventKey: row.itemKeys[0] }),
        ...(row.items[0] === undefined ? {} : { eventName: row.items[0] }),
        ...(row.periodKey === undefined ? {} : { periodKey: row.periodKey }),
        ...(row.consensus === undefined ? {} : { consensus: row.consensus }),
        scheduledAt: row.scheduledAt
      })
      write.broadcastSaved({ batchId: row.batchId, occurredAt: row.submittedAt,
        titleParams: content.titleParams, payload: content.payload })
    })
    log.record({ id: 'auto:2', trigger: 'auto', slot: '10min', scheduledAt: '2026-12-10T13:30:00.000Z',
      items: ['CPI 年率 · 美国'], summary: 'CPI 年率 · 美国 · 10 分钟后', submit: { state: 'delivered' },
      submittedAt: '2026-12-10T13:20:00.000Z', itemKeys: ['event-1'], periodKey: '2026-11',
      consensus: '3.7%' })
    const row = database.prepare('select title_params_json, payload_json from mi_work_log').get() as
      { title_params_json: string; payload_json: string }
    expect(JSON.parse(row.title_params_json)).toMatchObject({
      trigger: 'calendar-broadcast', object: 'CPI 年率 · 美国', period: '2026-11 期', releasedOn: '12-10 发布'
    })
    expect(JSON.parse(row.payload_json)).toMatchObject({ summary: '预期 3.7% · 待公布' })
    database.close(); calendar.close()
  })
})
