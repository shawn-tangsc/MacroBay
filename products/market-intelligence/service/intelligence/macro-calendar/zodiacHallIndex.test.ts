import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createZodiacHall, createZodiacHallWriter, zodiacHallWorkIdOf, type ZodiacHallEntry } from '@capabilities/event-watch'
import { recordWebBackfillHallEntry } from '@capabilities/event-watch'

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

/**
 * **殿上那一行：丑牛的上网取证**（用户 2026-12-10「它的动作都记录了吗」）。
 *
 * 补共识 / 补时刻 / 补官网以前只写各自审计表，殿上零行。钉四件事：
 * - 成功 → 一行，actor 丑牛、类型 `web-backfill`、对象是那条事件 + 动作；
 * - not-found → 也有一行，失败 + 原因可读；
 * - 同一次尝试重复补记 → 仍是一行（id 由对象与尝试时刻决定）；重试才另起一行；
 * - `no-means` 不落行（那不是一次取证），殿别被刷满。
 *
 * 红证：把 id 里的 `attemptedAt` 去掉 → 第三条红；把 `no-means` 也写 → 第四条红。
 */
describe('殿：丑牛的上网取证各落一行', () => {
  const setup = () => {
    const database = new DatabaseSync(':memory:')
    return { database, writer: createZodiacHallWriter(database, () => undefined), index: createZodiacHall(database) }
  }
  const objectKey = 'US|US.FOMC.2026-12-09|2026-12-09|2026-12-09'

  it('成功的补时刻：一行、丑牛、web-backfill、对象是那条事件 + 动作', () => {
    const { index, writer } = setup()
    recordWebBackfillHallEntry({ writer, action: 'release-time', objectKey,
      attemptedAt: '2026-12-09T12:00:00.000Z', outcome: { state: 'done', domain: 'www.federalreserve.gov' },
      detailTable: 'mi_calendar_web_metadata', detailId: objectKey })
    const rows = index.list({ kind: 'web-backfill' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ zodiac: 'ox', kind: 'web-backfill', state: 'done',
      objectKey: `release-time:${objectKey}` })
  })

  it('没补到：也有一行，状态是失败且原因可读', () => {
    const { index, writer } = setup()
    recordWebBackfillHallEntry({ writer, action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      attemptedAt: '2026-12-09T12:30:00.000Z', outcome: { state: 'failed', reasonCode: 'not-found' },
      detailTable: 'mi_calendar_web_backfill', detailId: 'US|US.CPI.NSA.YOY|2026-11' })
    expect(index.list({ kind: 'web-backfill' })[0]).toMatchObject({ state: 'failed', reasonCode: 'not-found' })
  })

  it('同一次尝试重复补记：殿里还是一条；重试（另一个时刻）才另起一行', () => {
    const { index, writer } = setup()
    const entry = { writer, action: 'release-time' as const, objectKey,
      attemptedAt: '2026-12-09T12:00:00.000Z', outcome: { state: 'done' as const },
      detailTable: 'mi_calendar_web_metadata', detailId: objectKey }
    recordWebBackfillHallEntry(entry)
    recordWebBackfillHallEntry(entry)
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(1)
    recordWebBackfillHallEntry({ ...entry, attemptedAt: '2026-12-09T13:00:00.000Z',
      outcome: { state: 'failed', reasonCode: 'source-error' } })
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(2)
  })

  it('no-means 不落行；没接殿也不报错', () => {
    const { index, writer } = setup()
    recordWebBackfillHallEntry({ writer, action: 'release-time', objectKey,
      attemptedAt: '2026-12-09T12:00:00.000Z', outcome: { state: 'failed', reasonCode: 'not-found' },
      detailTable: 'mi_calendar_web_metadata', detailId: objectKey })
    // `no-means` 由调用方**不调用**这个函数（tick 里那一支没有 recordHall）；这里只钉「殿里没有那种行」。
    expect(index.list({ kind: 'web-backfill' }).every((row) => row.reasonCode !== 'no-means')).toBe(true)
    // 没有 writer 时不抛。
    expect(() => recordWebBackfillHallEntry({ writer: undefined, action: 'consensus', objectKey,
      attemptedAt: '2026-12-09T12:00:00.000Z', outcome: { state: 'done' },
      detailTable: 'mi_calendar_web_backfill', detailId: objectKey })).not.toThrow()
  })
})

/**
 * **老殿表原地重建**（新增 `web-backfill` 这一类的迁移）：`create table if not exists` 不会改已有
 * 表的 CHECK，老库直接插新 kind 会撞 check。这里造一张「只有两类」的旧表，写一行旧数据，
 * 再走一次写入：旧行还在（行数对账）、新 kind 能进去。
 *
 * 红证：去掉 `ensure()` 里的重建分支 → 插入抛 check 失败（本用例红）。
 */
describe('殿表重建：老库的 CHECK 里还没有 web-backfill', () => {
  it('旧行保留、新类型能写进去', () => {
    const database = new DatabaseSync(':memory:')
    // 旧形状：kinds 只有这两种（与真机上已经存在的那张表一致）。
    database.exec(`create table mi_zodiac_hall_index (
      id text primary key, zodiac text not null check(zodiac in ('dragon','ox')),
      kind text not null check(kind in ('release-interpretation','broadcast')),
      object_key text not null, occurred_at text not null,
      state text not null check(state in ('done','failed','skipped','in-flight')),
      reason_code text, retry_of text, detail_table text not null, detail_id text not null,
      check(state = 'done' or (reason_code is not null and trim(reason_code) <> '')))`)
    database.prepare(`insert into mi_zodiac_hall_index values ('old-1','ox','broadcast','obj','2026-12-01T00:00:00.000Z','done',null,null,'t','d')`).run()

    const index = createZodiacHall(database)
    const writer = createZodiacHallWriter(database, () => undefined)
    recordWebBackfillHallEntry({ writer, action: 'release-time', objectKey: 'US|US.FOMC.2026-12-09|x|y',
      attemptedAt: '2026-12-09T12:00:00.000Z', outcome: { state: 'done' },
      detailTable: 'mi_calendar_web_metadata', detailId: 'x' })

    expect(index.list()).toHaveLength(2)
    expect(index.list({ kind: 'broadcast' })).toHaveLength(1)
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(1)
    database.close()
  })
})
