import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { createMarketCalendarEventRepository } from './marketCalendarEventRepository'
import { parseZeroXRouterEconomicData } from './zeroXRouterEconomicDataParser'
import { readCalendarValueIdentities } from './marketCalendarValueIdentities'

/**
 * 值身份接进市场页：reader 的铅笔要的三段（国家｜指标码｜期次）从**台账**来。
 *
 * 今天只有 narwhal 行自带身份，0xrouter 行没有 → 铅笔只有 6% 的行有（真机 2026-11-28）。
 * 这一层只负责把台账给出的身份搬到行上、并喂给标准值投影；判据（fail-closed 四条）在
 * `resolveCalendarValueIdentity` 一处。
 */
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))
const scope = { providerId: '0xrouter', descriptorId: 'macro-calendar-0xrouter-economic-data', locale: 'zh', month: '2026-11' }
const asOf = '2026-11-27T09:00:00.000Z'
const query = { month: '2026-11', locale: 'zh', asOf }

async function setup(options: Readonly<{ withLedger: boolean; standardValues?: Record<string, string>; standardProviderId?: string
  valueOverrides?: { get: (key: string) => unknown; refresh: () => Promise<boolean>; apply: () => void; remove: (key: string) => void } }>) {
  const { createMarketCalendarPublicQueryService } = await import('./marketCalendarPublicQueryService')
  const database = new DatabaseSync(':memory:')
  databases.push(database)
  const repository = createMarketCalendarEventRepository({ database, cursorKey: Buffer.alloc(32, 1),
    resolveCollectionContext: () => ({ ...scope, detectedAt: '2026-11-27T08:00:00.000Z',
      evidence: { providerId: scope.providerId, descriptorId: scope.descriptorId,
        rawRecordId: 'raw', evidenceHash: 'a'.repeat(64) } }),
    now: () => '2026-11-27T08:00:00.000Z',
    readCapacity: () => ({ marketBytes: 0, walBytes: 0, freeBytes: 10 * 1024 ** 3, archiveAvailable: true }) })

  // 一条法国 CPI 观测：三位国家码、源事件 id 与真库那条同形。
  const data = [{ calendarId: '215059', id: 79643, calendarName: '法国 CPI(月率)', locale: 'zh', star: 3,
    pubTimestamp: Date.parse('2026-11-27T07:45:00.000Z'), estimateValue: -0.4, preValue: 0.4, pubValue: 0.1,
    countryCode: 'FRA', countryName: '法国' }]
  expect(repository.appendCollection({ ...scope, collectionId: 'c1', parserVersion: 'derived',
    parseResult: parseZeroXRouterEconomicData({ code: 200, msg: '', data }, 'zh') }).state).toBe('succeeded')

  if (options.withLedger) {
    database.exec('create table mi_calendar_event_source_ids (provider_id text not null, source_event_id text not null, country_code text not null, metric_key text not null, period_key text not null, first_scheduled_date text not null, observed_at text not null, primary key(provider_id, source_event_id))')
    database.prepare('insert into mi_calendar_event_source_ids values (?,?,?,?,?,?,?)')
      .run('0xrouter', '["215059",79643]', 'FR', 'FR.CONSUMER_PRICE.NONE.MOM', '2026-11', '2026-11-27', '2026-11-27T08:00:00.000Z')
  }
  if (options.standardValues !== undefined) {
    database.exec(`create table mi_calendar_events (country_code text not null, metric_key text not null, period_key text not null,
      scheduled_date text not null, first_scheduled_date text not null, scheduled_at text, values_json text not null, observed_at text not null)`)
    database.prepare('insert into mi_calendar_events values (?,?,?,?,?,?,?,?)')
      .run('FR', 'FR.CONSUMER_PRICE.NONE.MOM', '2026-11', '2026-11-27', '2026-11-27', '2026-11-27T07:45:00.000Z',
        JSON.stringify(options.standardValues), '2026-11-27T08:10:00.000Z')
  }
  const service = createMarketCalendarPublicQueryService({ repository,
    readStandardProjection: (input) => {
      try {
        const row = database.prepare('select values_json, observed_at from mi_calendar_events where country_code=? and metric_key=? and period_key=? order by scheduled_date desc limit 1')
          .get(input.countryCode, input.metricKey, input.periodKey) as { values_json?: string; observed_at?: string } | undefined
        if (row?.values_json === undefined || row.observed_at === undefined) return undefined
        const values = JSON.parse(row.values_json) as Record<string, unknown>
        const shown = (key: string) => typeof values[key] === 'string' && values[key] !== '' ? { displayValue: values[key] as string } : null
        return { providerActual: shown('actual'), providerPrevious: shown('previous'), consensus: shown('consensus'),
          sourceObservedAt: row.observed_at, valueSourceProviders: [options.standardProviderId ?? 'narwhal'] }
      } catch { return undefined }
    },
    readValueIdentities: (keys) => readCalendarValueIdentities(database, keys),
    ...(options.valueOverrides === undefined ? {} : { valueOverrides: options.valueOverrides as never }) })
  return { service, database, repository }
}

it('gives a 0xrouter row its identity through the ledger, and the standard values follow it', async () => {
  const { service } = await setup({ withLedger: true, standardValues: { consensus: '-0.4%', previous: '0.4%', actual: '0.1%' } })
  const page = service.queryMonth(query)
  expect(page.state).toBe('available')
  if (page.state !== 'available') return

  const event = page.events[0]!
  // 铅笔要的三段：国家（行上的）+ 指标码 + 期次（台账给的）。
  expect(event.eventNameKey).toBe('FR.CONSUMER_PRICE.NONE.MOM')
  expect(event.periodKey).toBe('2026-11')
  // 标准行有值 → 值从标准行来，coverage 升成 available（这是可见变化，架构师 §4.1）。
  expect(event.consensus?.displayValue).toBe('-0.4%')
  // 这条标准行是市场那路双写进来的（narwhal），所以「市场 · 未验证」必须还在。
  expect(event.coverage).toBe('observed-unverified')
})

it('leaves the row without identity when the ledger has no row for it (fail-closed)', async () => {
  const { service } = await setup({ withLedger: false })
  const page = service.queryMonth(query)
  if (page.state !== 'available') return
  const event = page.events[0]!
  expect(event.eventNameKey).toBeUndefined()
  expect(event.periodKey).toBeUndefined()
  expect(event.coverage).toBe('observed-unverified')
})

it('keeps the reader\'s override when the ledger row is missing, and applies it again when it returns', async () => {
  // §1.1 / 清单 12：身份暂时消失只影响显示与写入，**不许把 store 里的覆盖删掉**。
  const rows = new Map<string, { actual?: { displayValue: string }; updatedAt: string }>([
    ['FR|FR.CONSUMER_PRICE.NONE.MOM|2026-11', { actual: { displayValue: '0.9%' }, updatedAt: '2026-11-27T08:30:00.000Z' }]
  ])
  const { service, database } = await setup({ withLedger: true, standardValues: { consensus: '-0.4%', actual: '0.1%' },
    valueOverrides: { get: (key: string) => rows.get(key), refresh: async () => true, apply: () => undefined,
      remove: (key: string) => { rows.delete(key) } } })

  const first = service.queryMonth(query)
  if (first.state !== 'available') throw new Error('expected available')
  expect(first.events[0]?.providerActual?.displayValue).toBe('0.9%')

  // 台账暂时缺行：身份没了 → 显示回到观测值，但覆盖**还在**。
  database.exec('delete from mi_calendar_event_source_ids')
  const second = service.queryMonth(query)
  if (second.state !== 'available') throw new Error('expected available')
  expect(second.events[0]?.eventNameKey).toBeUndefined()
  expect(second.events[0]?.providerActual?.displayValue).not.toBe('0.9%')
  expect(rows.has('FR|FR.CONSUMER_PRICE.NONE.MOM|2026-11')).toBe(true)

  // 台账回来 → 同一条覆盖再次生效。
  database.prepare('insert into mi_calendar_event_source_ids values (?,?,?,?,?,?,?)')
    .run('0xrouter', '["215059",79643]', 'FR', 'FR.CONSUMER_PRICE.NONE.MOM', '2026-11', '2026-11-27', '2026-11-27T08:00:00.000Z')
  const third = service.queryMonth(query)
  if (third.state !== 'available') throw new Error('expected available')
  expect(third.events[0]?.providerActual?.displayValue).toBe('0.9%')
})

it('says the whole month is unavailable when the standard table cannot be read, and logs a stable code without values', async () => {
  // 缺列（结构坏）：**不是**「这一行没有标准值」。整页说读不到，绝不拿观测值顶上。
  const { database, repository } = await setup({ withLedger: true })
  database.exec(`create table mi_calendar_events (country_code text not null, metric_key text not null, period_key text not null,
    scheduled_date text not null, values_json text not null, observed_at text not null)`)
  database.prepare('insert into mi_calendar_events values (?,?,?,?,?,?)')
    .run('FR', 'FR.CONSUMER_PRICE.NONE.MOM', '2026-11', '2026-11-27', JSON.stringify({ consensus: '-0.4%', actual: '0.1%' }), '2026-11-27T08:10:00.000Z')

  const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = []
  const { createMarketCalendarPublicQueryService } = await import('./marketCalendarPublicQueryService')
  const { readStandardProjectionFrom } = await import('./marketCalendarStandardProjection')
  const service = createMarketCalendarPublicQueryService({
    repository: repository as never,
    readValueIdentities: (keys) => readCalendarValueIdentities(database, keys),
    readStandardProjection: (input) => readStandardProjectionFrom(database, input),
    log: (level, event, fields) => logs.push({ level, event, ...(fields === undefined ? {} : { fields }) })
  })

  expect(service.queryMonth(query)).toMatchObject({ state: 'unavailable' })
  expect(logs).toHaveLength(1)
  expect(logs[0]).toMatchObject({ level: 'error', event: 'macro-calendar.standard-projection-read-failed' })
  expect(logs[0]!.fields).toMatchObject({ stage: 'prepare', countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' })
  // 不带任何值（值可能还没核验）。
  expect(JSON.stringify(logs[0]!.fields)).not.toMatch(/-0\.4|0\.1/)
})
