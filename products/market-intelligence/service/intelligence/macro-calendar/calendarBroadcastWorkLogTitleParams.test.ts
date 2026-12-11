import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'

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
})
