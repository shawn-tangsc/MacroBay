import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { parkDuplicateRows, sameReleaseValues } from './marketCalendarStandardDuplicateHealing'

/**
 * **存量同码同期重复的收口**（2026-12-10；Chief：「先停靠、验过再删」）。
 *
 * 真库那两对的形状：同一 (国家, 码, 期次)、首发布日不同（11-10 / 12-10）、值一致
 * （其中一对一行来自 BLS、一行来自 0xrouter）。要钉住：
 * ① 值一致 → 保留最早那行、另一行**先停靠成 duplicate 再删**（不许静默丢）；
 * ② 值不同 → 终值/修订，**一行都不动**（并报出来）；
 * ③ 干跑只出报告、库不变；执行一次之后再跑是 0（幂等）。
 */
const identity = { countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10' }

function seed(database: DatabaseSync, rows: readonly Readonly<{ firstScheduledDate: string; valuesJson: string
  providerId: string; sourceEventId: string }>[]): void {
  for (const row of rows) {
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: identity.metricKey, periodKey: identity.periodKey,
      scheduledDate: '2026-12-10', firstScheduledDate: row.firstScheduledDate, timePrecision: 'date',
      status: 'scheduled', valuesJson: row.valuesJson, valueState: 'missing', identityKind: 'code',
      sourceProviderId: row.providerId, sourceEventId: row.sourceEventId, parserVersion: 'v1',
      observedAt: '2026-12-10T13:06:52.606Z', firstSeenAt: '2026-12-10T13:06:52.606Z',
      eventType: 'economic-indicator'
    })
  }
}

const rows = (database: DatabaseSync) => database.prepare(`select first_scheduled_date, source_provider_id
  from mi_calendar_events where metric_key = ? order by first_scheduled_date`).all(identity.metricKey) as
  Array<{ first_scheduled_date: string; source_provider_id: string }>

describe('存量重复收口', () => {
  it('① 值一致：保留最早那行，另一行先停靠 duplicate 再删', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    seed(database, [
      { firstScheduledDate: '2026-11-10', valuesJson: '{"actual":"0.4%","previous":"0.4%"}',
        providerId: 'macro-calendar-bls', sourceEventId: 'US.CPI.RELEASE.2026-M10' },
      { firstScheduledDate: '2026-12-10', valuesJson: '{"previous":"0.4%","actual":"0.4%"}',
        providerId: '0xrouter', sourceEventId: '["215371",80523]' }
    ])
    const report = parkDuplicateRows(database, { identities: [identity], detectedAt: '2026-12-10T14:00:00.000Z' })
    expect(report.entries).toMatchObject([{ metricKey: identity.metricKey, kept: '2026-11-10', removed: '2026-12-10' }])
    expect(rows(database)).toMatchObject([{ first_scheduled_date: '2026-11-10', source_provider_id: 'macro-calendar-bls' }])
    const parked = database.prepare('select reason, source_key, raw_json from mi_calendar_unmapped').all() as
      Array<{ reason: string; source_key: string; raw_json: string }>
    expect(parked).toHaveLength(1)
    expect(parked[0]).toMatchObject({ reason: 'duplicate', source_key: '["215371",80523]' })
    expect(JSON.parse(parked[0]!.raw_json)).toMatchObject({ duplicateOf: '2026-11-10', healing: 'stock-duplicate-parked' })
    database.close()
  })

  it('② 值不同（终值/修订）：一行都不动，并报出来', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    seed(database, [
      { firstScheduledDate: '2026-11-10', valuesJson: '{"actual":"0.3%"}', providerId: '0xrouter', sourceEventId: 'a' },
      { firstScheduledDate: '2026-12-10', valuesJson: '{"actual":"0.4%"}', providerId: '0xrouter', sourceEventId: 'b' }
    ])
    const report = parkDuplicateRows(database, { identities: [identity] })
    expect(report.entries).toHaveLength(0)
    expect(report.skipped).toMatchObject([{ metricKey: identity.metricKey, reason: 'values-differ' }])
    expect(rows(database)).toHaveLength(2)
    database.close()
  })

  it('③ 干跑不动库；执行一次后再跑是 0（幂等）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    seed(database, [
      { firstScheduledDate: '2026-11-10', valuesJson: '{"previous":"3.7%"}', providerId: '0xrouter', sourceEventId: 'a' },
      { firstScheduledDate: '2026-12-10', valuesJson: '{"previous":"3.7%"}', providerId: '0xrouter', sourceEventId: 'b' }
    ])
    const dry = parkDuplicateRows(database, { identities: [identity], dryRun: true })
    expect(dry.entries).toHaveLength(1)
    expect(rows(database)).toHaveLength(2)
    expect(database.prepare('select count(*) n from mi_calendar_unmapped').get()).toMatchObject({ n: 0 })
    expect(parkDuplicateRows(database, { identities: [identity] }).entries).toHaveLength(1)
    expect(rows(database)).toHaveLength(1)
    expect(parkDuplicateRows(database, { identities: [identity] }).entries).toHaveLength(0)
    database.close()
  })

  it('测度比较不看键序，也不把缺值当不同', () => {
    expect(sameReleaseValues('{"actual":"0.4%","previous":"0.4%"}', '{"previous":"0.4%","actual":"0.4%"}')).toBe(true)
    expect(sameReleaseValues('{}', '{"previous":""}')).toBe(true)
    expect(sameReleaseValues('{"actual":"0.4%"}', '{"actual":"0.5%"}')).toBe(false)
  })
})
