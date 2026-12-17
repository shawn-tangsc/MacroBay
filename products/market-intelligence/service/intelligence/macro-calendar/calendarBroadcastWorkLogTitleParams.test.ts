import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'
import { wireCalendarBroadcastWorkLog } from './calendarBroadcastWorkLogWiring'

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
    const row = database.prepare('select title_params_json, payload_json from agent_hall_work_log').get() as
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
   * 红证：把接线里那两行透传去掉 → 摘要退回「机构预期未取到」。
   */
  it('记录行带着期次与预期 → 摘要写「预期 X · 待公布」，期次单独一个参数', () => {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const calendar = new DatabaseSync(':memory:')
    wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites: write }).log.record({
      id: 'auto:2', trigger: 'auto', slot: '10min', scheduledAt: '2026-12-10T13:30:00.000Z',
      items: ['CPI 年率 · 美国'], objectNames: ['CPI 年率'], summary: 'CPI 年率 · 美国 · 10 分钟后',
      submit: { state: 'delivered' }, submittedAt: '2026-12-10T13:20:00.000Z', itemKeys: ['event-1'],
      workLogFacts: { periodKey: '2026-11', consensus: '3.7%' }
    })
    const row = database.prepare('select title_params_json, payload_json from agent_hall_work_log').get() as
      { title_params_json: string; payload_json: string }
    expect(JSON.parse(row.title_params_json)).toMatchObject({
      trigger: 'calendar-broadcast', object: 'CPI 年率', period: '2026-11 期', releasedOn: '12-10 发布'
    })
    expect(JSON.parse(row.payload_json)).toMatchObject({ summary: '预期 3.7% · 待公布' })
    database.close(); calendar.close()
  })

  /**
   * **批内期次与预期不是批属性**（用户 2026-12-12，2026-12-15 那批真库：九条里四条 2026-11、
   * 六条 2026-12，预期 5.0/0.2/5.8/-0.1 各不相同、六条根本没有预期）。
   * 判据：期次不同 → 不许出现单一 `period`，两个期次都要在 `periods` 里；预期不一致 → 摘要不许写单值句。
   */
  it('批内两种期次、预期不一致 → 写多值期次、摘要降级成条数（不许拿第一条代表整批）', () => {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const calendar = new DatabaseSync(':memory:')
    wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites: write }).log.record({
      id: 'auto:3', trigger: 'auto', slot: '1h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: ['核心 PPI 年率 · 美国', '核心 PPI 月率 · 美国', '纽约联储制造业就业 · 美国'],
      objectNames: ['核心 PPI 年率', '核心 PPI 月率', '纽约联储制造业就业'],
      summary: '三条', submit: { state: 'delivered' }, submittedAt: '2026-12-15T13:20:00.000Z',
      itemKeys: ['k1', 'k2', 'k3'],
      workLogFacts: { items: [
        { periodKey: '2026-11', consensus: '5.0%' },
        { periodKey: '2026-11', consensus: '0.2%' },
        { periodKey: '2026-12' }
      ] }
    })
    const row = database.prepare('select title_params_json, payload_json from agent_hall_work_log').get() as
      { title_params_json: string; payload_json: string }
    const params = JSON.parse(row.title_params_json) as Record<string, string>
    expect(params.period, '不许挑一个期次代表整批').toBeUndefined()
    expect(params.periods).toBe('2026-11 期 / 2026-12 期')
    const summary = (JSON.parse(row.payload_json) as { summary?: string }).summary ?? ''
    expect(summary, '预期不一致时不许写单值句').not.toContain('预期')
    expect(summary).toBe('本批 3 条 · 待公布')
    database.close(); calendar.close()
  })

  it('批内期次与预期全同 → 照旧写单一期次与「预期 X」（这一档不许也被删掉）', () => {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const calendar = new DatabaseSync(':memory:')
    wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites: write }).log.record({
      id: 'auto:4', trigger: 'auto', slot: '1h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: ['CPI 年率 · 美国', '核心 CPI 年率 · 美国'],
      objectNames: ['CPI 年率', '核心 CPI 年率'],
      summary: '两条', submit: { state: 'delivered' }, submittedAt: '2026-12-15T13:20:00.000Z',
      itemKeys: ['k1', 'k2'],
      workLogFacts: { items: [{ periodKey: '2026-11', consensus: '3.7%' },
        { periodKey: '2026-11', consensus: '3.7%' }] }
    })
    const row = database.prepare('select title_params_json, payload_json from agent_hall_work_log').get() as
      { title_params_json: string; payload_json: string }
    const params = JSON.parse(row.title_params_json) as Record<string, string>
    expect(params.period).toBe('2026-11 期')
    expect(params.periods).toBeUndefined()
    expect((JSON.parse(row.payload_json) as { summary?: string }).summary).toBe('预期 3.7% · 待公布')
    database.close(); calendar.close()
  })

  /**
   * **`object` 只放指标名**（用户 2026-12-11）：国家是这一批的属性，不进对象格。
   * 判据：`items` 是带国家的展示名时，`object` 里仍不出现国家；多条超过 3 条写「首条 等 N 条」。
   * 红证：把内容模块里的 `objectNames ?? items` 改回只用 `items` → 本用例红（对象里带「· 美国」）。
   */
  it('object 不带国家：≤3 条写「A + B」，超过写「首条 等 N 条」（N = 本批实际条数）', () => {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const calendar = new DatabaseSync(':memory:')
    const wired = wireCalendarBroadcastWorkLog({ database: calendar, workLogWrites: write })
    const items = ['核心 PPI 年率', '核心 PPI 月率', 'PPI 年率', 'PPI 月率', '纽约联储制造业']
    wired.log.record({
      id: 'auto:3', trigger: 'auto', slot: '24h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: items.map((name) => `${name} · 美国`), objectNames: items,
      summary: '…', submit: { state: 'delivered' }, submittedAt: '2026-12-11T11:22:15.780Z'
    })
    const row = database.prepare('select title_params_json from agent_hall_work_log').get() as { title_params_json: string }
    const params = JSON.parse(row.title_params_json) as { object: string }
    expect(params.object).toBe('核心 PPI 年率 等 5 条')
    expect(params.object).not.toContain('美国')

    // 三条以内并列，不写「等 N 条」。
    const small = new DatabaseSync(':memory:')
    createWorkLogStore(small)
    const smallWrite = createWorkLogWritePoints({ database: small, workLog: createWorkLogStore(small) })
    const smallCalendar = new DatabaseSync(':memory:')
    wireCalendarBroadcastWorkLog({ database: smallCalendar, workLogWrites: smallWrite }).log.record({
      id: 'auto:4', trigger: 'auto', slot: '24h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: ['核心 PPI 年率 · 美国', '核心 PPI 月率 · 美国'], objectNames: ['核心 PPI 年率', '核心 PPI 月率'],
      summary: '…', submit: { state: 'delivered' }, submittedAt: '2026-12-11T11:22:15.780Z'
    })
    const smallRow = small.prepare('select title_params_json from agent_hall_work_log').get() as { title_params_json: string }
    expect((JSON.parse(smallRow.title_params_json) as { object: string }).object).toBe('核心 PPI 年率 + 核心 PPI 月率')
    database.close(); calendar.close(); small.close(); smallCalendar.close()
  })
})
