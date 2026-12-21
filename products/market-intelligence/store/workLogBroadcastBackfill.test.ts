import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '@platform/agent-hall'
import { createWorkLogWritePoints } from '@platform/agent-hall'

/**
 * W5 启动对账补记播报行（2026-12-11 真库事故）：同一批播报在殿上出现了**两行**——
 * 一行带参数与摘要，一行是 `:delivered` 后缀的空 `{}`。
 *
 * 根因不在「有第二个写点」：殿上只有 `broadcastSaved` 一个。启动对账拿日志行的 `id`
 * （= `批 id + :提交状态`）当批身份，认不出实时写的那行，于是又补了一行；补出来的那一行
 * 还不带参数与摘要。
 *
 * 两条判据：
 * 1. 同一批已有行 → 对账**不**再补一行；
 * 2. 实时行缺失时，对账补出来的就是那一行**且带对象、期次、发布日与摘要**，标题走播报键。
 */

const T0 = '2026-12-11T01:00:00.000Z'
const BATCH = 'auto:calendar-broadcast:US:2026-12-15T13:30:00.000Z:1440'
const OX = 'pages.intelligence.portal.dashboard.workLog.title.ox'

function workLogRows(database: DatabaseSync): Array<Record<string, unknown>> {
  return database.prepare('select * from agent_hall_work_log order by revision').all() as Array<Record<string, unknown>>
}

const CONTENT = {
  titleParams: { object: '核心 PPI 年率 等 9 条', period: '2026-11 期', releasedOn: '12-15 发布' },
  payload: { summary: '预期 5.0% · 待公布' }
} as const

describe('W5 启动对账：同一批只留一行', () => {
  it('实时行已经在：对账不补第二行', () => {
    const database = new DatabaseSync(':memory:')
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })

    expect(points.broadcastSaved({ batchId: BATCH, occurredAt: T0, titleParams: { ...CONTENT.titleParams }, payload: { ...CONTENT.payload } })).toBe(true)
    expect(points.backfillBusinessRows('broadcast', [{ key: BATCH, occurredAt: T0 }])).toBe(0)
    expect(workLogRows(database)).toHaveLength(1)
    database.close()
  })

  it('实时行缺失：补出来的那行带对象、期次、发布日与摘要，标题走播报键', () => {
    const database = new DatabaseSync(':memory:')
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })

    expect(points.backfillBusinessRows('broadcast', [{
      key: BATCH,
      occurredAt: T0,
      content: { titleParams: { ...CONTENT.titleParams }, payload: { ...CONTENT.payload } }
    }], { limit: 50, scanned: 1 })).toBe(1)

    const row = workLogRows(database)[0]!
    expect(row.work_key).toBe(`broadcast:${BATCH}`)
    expect(row.title_key).toBe(`${OX}.calendarBroadcast`)
    expect(JSON.parse(String(row.title_params_json))).toMatchObject({
      object: '核心 PPI 年率 等 9 条', period: '2026-11 期', releasedOn: '12-15 发布'
    })
    expect(JSON.parse(String(row.payload_json))).toMatchObject({ summary: '预期 5.0% · 待公布' })
    database.close()
  })
})
