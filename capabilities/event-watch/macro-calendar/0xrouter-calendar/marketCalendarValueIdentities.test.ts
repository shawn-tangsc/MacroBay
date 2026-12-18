import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { readCalendarValueIdentities, resolveCalendarValueIdentity } from './marketCalendarValueIdentities'

/**
 * 值身份（`国家|指标码|期次`）从哪来：narwhal 自带，其余走台账批量查一次。
 *
 * 四个 fail-closed 判据一条都不能少——填错身份比没有铅笔更坏：读者写在 A 上的数会出现在 B 上。
 */
const identity = { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' }

describe('resolving one row\'s value identity', () => {
  it('lets the identity a row already carries pass through untouched', () => {
    expect(resolveCalendarValueIdentity({ ownIdentity: identity, observationCountryCode: 'FR' })).toEqual(identity)
  })

  it('takes the ledger identity when the row carries none, normalizing the country on both sides', () => {
    // 观测行存的是三位 `FRA`，台账归一成了 `FR`：两边各过一次归一器才比得上。
    expect(resolveCalendarValueIdentity({ ledgerIdentities: [identity], observationCountryCode: 'FRA' })).toEqual(identity)
  })

  it('refuses when the ledger has nothing for this row', () => {
    expect(resolveCalendarValueIdentity({ ledgerIdentities: [], observationCountryCode: 'FR' })).toBeUndefined()
    expect(resolveCalendarValueIdentity({ observationCountryCode: 'FR' })).toBeUndefined()
  })

  it('refuses when the row\'s country disagrees with the ledger', () => {
    // 真库那条冲突：观测 GB、台账 AT。
    expect(resolveCalendarValueIdentity({ ledgerIdentities: [{ ...identity, countryCode: 'AT' }], observationCountryCode: 'GB' })).toBeUndefined()
    expect(resolveCalendarValueIdentity({ ledgerIdentities: [identity], observationCountryCode: null })).toBeUndefined()
  })

  it('refuses an identity with an empty segment', () => {
    for (const broken of [{ ...identity, countryCode: '' }, { ...identity, metricKey: ' ' }, { ...identity, periodKey: '' }]) {
      expect(resolveCalendarValueIdentity({ ledgerIdentities: [broken], observationCountryCode: 'FR' })).toBeUndefined()
    }
  })

  it('refuses when one source event id resolves to two different identities', () => {
    const other = { ...identity, periodKey: '2026-10' }
    expect(resolveCalendarValueIdentity({ ledgerIdentities: [identity, other], observationCountryCode: 'FR' })).toBeUndefined()
    // 同一身份出现两次不算歧义。
    expect(resolveCalendarValueIdentity({ ledgerIdentities: [identity, { ...identity }], observationCountryCode: 'FR' })).toEqual(identity)
  })
})

describe('reading the ledger for a whole page at once', () => {
  function database(): DatabaseSync {
    const db = new DatabaseSync(':memory:')
    db.exec(`create table mi_calendar_event_source_ids (provider_id text not null, source_event_id text not null,
      country_code text not null, metric_key text not null, period_key text not null, first_scheduled_date text not null,
      observed_at text not null, primary key(provider_id, source_event_id))`)
    const insert = db.prepare('insert into mi_calendar_event_source_ids values (?,?,?,?,?,?,?)')
    insert.run('0xrouter', '["215059",79643]', 'FR', 'FR.CONSUMER_PRICE.NONE.MOM', '2026-11', '2026-11-27', '2026-11-28T08:00:00.000Z')
    insert.run('narwhal', '["215059",79643]', 'US', 'US.CPI.NSA.YOY', '2026-10', '2026-10-15', '2026-11-28T08:00:00.000Z')
    return db
  }

  it('keeps the two providers apart when their source ids collide', () => {
    const db = database()
    try {
      const map = readCalendarValueIdentities(db, [{ providerId: '0xrouter', sourceEventId: '["215059",79643]' },
        { providerId: 'narwhal', sourceEventId: '["215059",79643]' }])
      expect(map.get('0xrouter#["215059",79643]')).toEqual([identity])
      expect(map.get('narwhal#["215059",79643]')).toEqual([{ countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10' }])
    } finally { db.close() }
  })

  it('answers empty for a library that has no ledger table yet, instead of throwing', () => {
    const db = new DatabaseSync(':memory:')
    try {
      expect(readCalendarValueIdentities(db, [{ providerId: '0xrouter', sourceEventId: 'x' }]).size).toBe(0)
    } finally { db.close() }
  })
})
