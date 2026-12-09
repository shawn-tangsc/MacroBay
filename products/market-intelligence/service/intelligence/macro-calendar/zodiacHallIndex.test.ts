import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createZodiacHall, createZodiacHallWriter, zodiacHallWorkIdOf, type ZodiacHallEntry } from './zodiacHallIndex'

/**
 * 殿的薄索引：**只回答谁、哪一场、做成没做成、是不是重做**。
 *
 * 这一组钉三件事：没做成必须说原因（约束挡，不靠自觉）、重做指向原条不覆盖、
 * 殿里不复制正文（列里根本没有正文可写）。
 */

const entry = (overrides: Partial<ZodiacHallEntry> = {}): ZodiacHallEntry => ({
  id: 'dragon:release-interpretation:US.CPI|2026-11:2026-12-10T13:45:00.000Z',
  zodiac: 'dragon',
  kind: 'release-interpretation',
  objectKey: 'US.CPI|2026-11',
  occurredAt: '2026-12-10T13:45:00.000Z',
  state: 'done',
  detailTable: 'mi_analysis_summaries',
  detailId: 'mi-sum-1',
  ...overrides
})

const hall = () => createZodiacHall(new DatabaseSync(':memory:'))

describe('十二生肖殿的薄索引', () => {
  it('没做成却没说原因：写入当场被拒（不是落一条没有理由的行）', () => {
    const store = hall()
    expect(() => store.record(entry({ state: 'skipped' }))).toThrow('zodiac-hall:reason-required')
    expect(() => store.record(entry({ state: 'failed', reasonCode: '   ' }))).toThrow('zodiac-hall:reason-required')
    expect(store.list()).toEqual([])
    // 带上原因就写得进去。
    store.record(entry({ state: 'skipped', reasonCode: 'no-new-reading' }))
    expect(store.list()[0]?.state).toBe('skipped')
  })

  it('重做不覆盖：两条行、后者指向原条，attempt 递增，原行一字不变', () => {
    const store = hall()
    const first = entry()
    store.record(first)
    const second = entry({
      id: `${first.id}#2`,
      retryOf: first.id,
      occurredAt: '2026-12-10T14:30:00.000Z',
      detailId: 'mi-sum-2'
    })
    store.record(second)

    const attempts = store.attemptsOf(first.objectKey, first.kind)
    expect(attempts.map((row) => row.id)).toEqual([first.id, second.id])
    expect(attempts[1]).toMatchObject({ retryOf: first.id, detailId: 'mi-sum-2' })
    // 原行没被改：指针仍指第一份明细。
    expect(attempts[0]).toMatchObject({ detailId: 'mi-sum-1' })
    expect(attempts[0]?.retryOf).toBeUndefined()
  })

  it('同一 id 重复写不新增（扫描一拍两次是常态）', () => {
    const store = hall()
    store.record(entry())
    store.record(entry())
    expect(store.list()).toHaveLength(1)
  })

  it('殿只存指针：表里没有正文/读数列，查询按生肖与类型收窄', () => {
    const database = new DatabaseSync(':memory:')
    const store = createZodiacHall(database)
    store.record(entry())
    store.record(entry({
      id: 'ox:broadcast:US.CPI|2026-11:2026-12-10T12:45:00.000Z',
      zodiac: 'ox', kind: 'broadcast', occurredAt: '2026-12-10T12:45:00.000Z',
      detailTable: 'mi_calendar_broadcast_log', detailId: 'auto:calendar-broadcast:US:…'
    }))

    const columns = (database.prepare(`select name from pragma_table_info('mi_zodiac_hall_index')`).all() as unknown as
      ReadonlyArray<{ name: string }>).map((column) => column.name)
    expect(columns.sort()).toEqual([
      'detail_id', 'detail_table', 'id', 'kind', 'object_key', 'occurred_at', 'reason_code', 'retry_of', 'state', 'zodiac'
    ])

    expect(store.list({ zodiac: 'ox' })).toHaveLength(1)
    expect(store.list({ kind: 'release-interpretation' })).toHaveLength(1)
    // 空数组＝确实没有这一类记录；读不到会抛错，不会伪装成空。
    expect(store.list({ zodiac: 'dragon', kind: 'broadcast' })).toEqual([])
  })
})

/**
 * 跨库写入口（Chief 2026-12-09 选的方案 1）：分析线只拿函数，不碰日历库连接；
 * 台账写失败不许拖垮分析——这时返回失败并留一条具名日志，绝不抛。
 */
describe('殿的跨库写入口', () => {
  const wire = () => {
    // 分析线只拿到 writer；日历库连接归装配层，测试里就是这一个 database。
    const database = new DatabaseSync(':memory:')
    const hall = createZodiacHall(database)
    const logged: string[] = []
    const writer = createZodiacHallWriter(database, (line) => { logged.push(line) })
    return { database, hall, writer, logged }
  }

  const entry = (overrides: Partial<ZodiacHallEntry> = {}): ZodiacHallEntry => ({
    id: zodiacHallWorkIdOf({
      zodiac: 'dragon', kind: 'release-interpretation',
      objectKey: 'US.CPI|2026-11', occurredAt: '2026-12-10T13:45:00.000Z'
    }),
    zodiac: 'dragon', kind: 'release-interpretation', objectKey: 'US.CPI|2026-11',
    occurredAt: '2026-12-10T13:45:00.000Z', state: 'done',
    detailTable: 'mi_analysis_summaries', detailId: 'mi-sum-1',
    ...overrides
  })

  it('① 写一条 release-interpretation：list 与 attemptsOf 都查得到', () => {
    const { hall, writer } = wire()
    expect(writer.record(entry())).toEqual({ ok: true })
    expect(hall.list({ kind: 'release-interpretation' })).toHaveLength(1)
    expect(hall.attemptsOf('US.CPI|2026-11', 'release-interpretation').map((row) => row.detailId)).toEqual(['mi-sum-1'])
  })

  it('② 同 id 重复写两次：一行（幂等）', () => {
    const { database, writer } = wire()
    expect(writer.record(entry())).toEqual({ ok: true })
    expect(writer.record(entry())).toEqual({ ok: true })
    const rows = database.prepare('select count(*) as n from mi_zodiac_hall_index').get() as { n: number }
    expect(rows.n).toBe(1)
  })

  it('③ 日历库没接上 / 写炸：返回失败 + 具名日志，**不外抛**（结论照样能落库）', () => {
    const missing = createZodiacHallWriter(undefined, () => undefined)
    const failed = missing.record(entry())
    expect(failed.ok).toBe(false)
    expect(failed.ok === false && failed.reason).toBe('unavailable')

    // 写炸：拿一个已经关掉的库当「装配给了坏句柄」。
    const closed = new DatabaseSync(':memory:')
    closed.close()
    const logged: string[] = []
    const broken = createZodiacHallWriter(closed, (line) => { logged.push(line) })
    expect(() => broken.record(entry())).not.toThrow()
    const result = broken.record(entry())
    expect(result.ok).toBe(false)
    expect(logged.some((line) => line.includes('ZODIAC_HALL_WRITE_FAILED'))).toBe(true)
  })

  it('重做必须指原条：attempt>1 却没有 retryOf 被拒，且有具名日志', () => {
    const { hall, writer } = wire()
    const first = entry()
    expect(writer.record(first)).toEqual({ ok: true })
    const second = entry({ id: zodiacHallWorkIdOf({ ...first, attempt: 2 }) })
    const rejected = writer.record(second, 2)
    expect(rejected.ok).toBe(false)
    expect(rejected.ok === false && rejected.reason).toBe('rejected')
    expect(hall.attemptsOf(first.objectKey, first.kind)).toHaveLength(1)

    // 带上 retryOf 才写得进去，并且 #attempt 让两条并排存在。
    expect(writer.record({ ...second, retryOf: first.id }, 2)).toEqual({ ok: true })
    expect(hall.attemptsOf(first.objectKey, first.kind).map((row) => row.id)).toEqual([first.id, second.id])
  })
})
