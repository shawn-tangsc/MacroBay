import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from './macroCalendarSqlite'
import { migrateMacroCalendarSchema } from './macroCalendarSchema'
import { readOptionsExpiryDayRows, writeOptionsExpiryRound } from './options-expiry/optionsExpiryDaysStore'
import { readOptionsExpiryPageEntries } from './options-expiry/optionsExpiryPageRead'

/**
 * **v26：按档到期表的原地重建**（2026-11-26 P0）。
 *
 * 用户在 v25 的旧形状上跑过一次：`mi_options_expiry_days` 里是 `call_share` / `put_share`，
 * 迁移版本却已经签到 25。v25 的 `create table if not exists` 在老库上整段被跳过，于是
 * 写口每轮报 `table mi_options_expiry_days has no column named open_interest_calls`、
 * 读口 `no such column`，月页整页读不出来。
 *
 * 这份夹具就是用户库的形状（DDL 逐字抄自实库），迁移后要能读、能写、能算出重要性。
 */
const OLD_DAYS_DDL = "CREATE TABLE mi_options_expiry_days (expiry_date text not null, currency text not null check(currency in ('BTC','ETH')), settlement_period text not null, expiry_at text not null, observed_at text not null, source_provider_id text not null, notional_usd real, open_interest_total real, call_share real, put_share real, state text not null check(state in ('available','missing-underlying-price')), missing_cause text check(missing_cause in ('noQuote','noUnderlyingPrice')), contract_count integer not null, check (state = 'available' or (notional_usd is null and open_interest_total is null and call_share is null and put_share is null)), primary key (expiry_date, currency, settlement_period, observed_at, source_provider_id))"

/** 代码这一版要求的列集合（新库与迁移后必须是同一份，顺序也一致）。 */
const NEW_COLUMNS = ['expiry_date', 'currency', 'settlement_period', 'expiry_at', 'observed_at',
  'source_provider_id', 'notional_usd', 'open_interest_total', 'open_interest_calls',
  'open_interest_puts', 'state', 'missing_cause', 'contract_count'] as const

const OBSERVED_AT = '2026-11-26T02:16:00.000Z'
const PROVIDER = 'deribit-options'

function columnsOf(database: ReturnType<typeof createMacroCalendarSqlite>['database']): readonly string[] {
  return (database.prepare("pragma table_info('mi_options_expiry_days')").all() as { name: string }[])
    .map((column) => column.name)
}

/**
 * 用户库的样子：表是 v25 的旧形状、版本号签到 25（26 还没跑过）。
 * 先在新库上跑完整迁移拿到 26 的标记，再删掉 26、把表换成旧 DDL，才和实库一一对应。
 */
function databaseAtTheOldShape() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  storage.database.exec('delete from mi_macro_calendar_migrations where version = 26')
  storage.database.exec('drop table mi_options_expiry_days')
  storage.database.exec(OLD_DAYS_DDL)
  // 四行真实形状：两行完整（BTC/ETH 同日）、一行缺价、一行 available 但 share 缺失（迁移要降成缺数）。
  storage.database.exec(`insert into mi_options_expiry_days values
    ('2026-11-27','BTC','month','2026-11-27T08:00:00.000Z','${OBSERVED_AT}','${PROVIDER}',6898594045.626,113644.4,0.539289221466258,0.460710778533742,'available',null,7),
    ('2026-11-27','ETH','month','2026-11-27T08:00:00.000Z','${OBSERVED_AT}','${PROVIDER}',617531236.01,364192,0.642419383182497,0.357580616817503,'available',null,5),
    ('2026-11-26','BTC','day','2026-11-26T08:00:00.000Z','${OBSERVED_AT}','${PROVIDER}',null,null,null,null,'missing-underlying-price','noUnderlyingPrice',3),
    ('2026-11-28','BTC','day','2026-11-28T08:00:00.000Z','${OBSERVED_AT}','${PROVIDER}',76896198.876,1266.6,null,null,'available',null,2)`)
  return storage
}

describe('migration 26: rebuild the per-period expiry table in place', () => {
  it('converts the two share columns back into call/put open interest and keeps every row', () => {
    const storage = databaseAtTheOldShape()
    try {
      const before = columnsOf(storage.database)
      expect(before, '夹具就是旧形状：没有旧列的话这条用例什么也没证明').toContain('call_share')

      migrateMacroCalendarSchema(storage.database)

      expect(columnsOf(storage.database)).toEqual([...NEW_COLUMNS])
      expect(storage.database.prepare('select count(*) n from mi_options_expiry_days').get()).toEqual({ n: 4 })
      const rows = readOptionsExpiryDayRows(storage.database, ['2026-11-27'])
      const btc = rows.find((row) => row.currency === 'BTC')
      // 采纳的是**旧行自己的** total × share，再四舍五入；不是重新编一个数。
      expect(btc?.openInterestCalls).toBe(Math.round(113644.4 * 0.539289221466258))
      expect(btc?.openInterestPuts).toBe(Math.round(113644.4 * 0.460710778533742))
      // available 那一行仍是 available，金额原样保留。
      expect(btc).toMatchObject({ state: 'available', notionalUsd: 6898594045.626, openInterestTotal: 113644.4 })
      // `available` 但缺 share 的旧行：新 CHECK 收不下它，降成缺数、数字全空——不编 0。
      const coerced = readOptionsExpiryDayRows(storage.database, ['2026-11-28'])
      expect(coerced[0]).toMatchObject({ state: 'missing-underlying-price', notionalUsd: null, openInterestCalls: null })
      // 两个索引跟着重建（drop 旧表时它们一起没了）。
      const indexes = (storage.database.prepare("select name from sqlite_master where type = 'index' and tbl_name = 'mi_options_expiry_days'").all() as { name: string }[])
        .map((row) => row.name)
      expect(indexes).toEqual(expect.arrayContaining(['idx_mi_options_expiry_days_round', 'idx_mi_options_expiry_days_day']))
      // 版本号签到 26，且这一版只跑一次。
      // v27（值来源集合列）、v28（该列的订正补跑）、v29（解读稿重生成留历史）之后，最高版本是 29——这条断言只钉「本文件的迁移确实落到了账本」。
      expect(storage.database.prepare('select max(version) v from mi_macro_calendar_migrations').get()).toEqual({ v: 29 })
    } finally { storage.close() }
  })

  it('is idempotent: a second startup changes neither the shape nor the rows', () => {
    const storage = databaseAtTheOldShape()
    try {
      migrateMacroCalendarSchema(storage.database)
      const first = storage.database.prepare('select count(*) n from mi_options_expiry_days').get()
      migrateMacroCalendarSchema(storage.database)
      expect(storage.database.prepare('select count(*) n from mi_options_expiry_days').get()).toEqual(first)
      expect(columnsOf(storage.database)).toEqual([...NEW_COLUMNS])
    } finally { storage.close() }
  })

  it('keeps the shipped column set identical to what an upgraded database ends up with', () => {
    const fresh = createMacroCalendarSqlite(':memory:')
    const upgraded = databaseAtTheOldShape()
    try {
      migrateMacroCalendarSchema(fresh.database)
      migrateMacroCalendarSchema(upgraded.database)
      // 这条就是防再犯：代码建出来的形状与「从老库升级完」的形状必须逐列相同。
      expect(columnsOf(fresh.database)).toEqual(columnsOf(upgraded.database))
      expect(columnsOf(fresh.database)).toEqual([...NEW_COLUMNS])
    } finally { fresh.close(); upgraded.close() }
  })

  it('reads the day back instead of swallowing the page, and writes a new round without the old error', () => {
    const storage = databaseAtTheOldShape()
    try {
      migrateMacroCalendarSchema(storage.database)
      // 读口：这一天以前在 prepare 就抛 `no such column`，整页随之塌掉。
      storage.database.exec(`insert into mi_options_expiry_rounds values
        ('${OBSERVED_AT}','${PROVIDER}',7516125281.636,'available',2)`)
      const [entry] = readOptionsExpiryPageEntries(storage.database, ['2026-11-27'], { enabled: true })
      expect(entry?.state).toBe('available')
      expect(entry?.btc?.notionalUsd).toBe(6898594045.626)
      expect(entry?.eth?.notionalUsd).toBe(617531236.01)
      // 对不上的那天（旧行被降成缺数）是「未提供」，不是「读不到」。
      expect(readOptionsExpiryPageEntries(storage.database, ['2026-11-28'], { enabled: true })[0]?.state)
        .toBe('missing-underlying-price')

      // 写口：迁移前这里每轮抛 `table ... has no column named open_interest_calls`。
      const written = writeOptionsExpiryRound(storage.database, [{
        expiryDate: '2026-12-25', currency: 'BTC', settlementPeriod: 'month',
        expiryAt: '2026-12-25T08:00:00.000Z', observedAt: '2026-11-26T03:16:00.000Z',
        notionalUsd: 1_200_000_000, openInterestTotal: 10_000, openInterestCalls: 6_000,
        openInterestPuts: 4_000, state: 'available', contracts: 4
      }], {
        observedAt: '2026-11-26T03:16:00.000Z', totalNotionalUsd: 1_200_000_000,
        state: 'available', scopeRowCount: 1
      }, PROVIDER)
      expect(written).toBe(1)
      expect(readOptionsExpiryDayRows(storage.database, ['2026-12-25'])[0]).toMatchObject({
        openInterestCalls: 6_000, openInterestPuts: 4_000, state: 'available'
      })
    } finally { storage.close() }
  })
})
