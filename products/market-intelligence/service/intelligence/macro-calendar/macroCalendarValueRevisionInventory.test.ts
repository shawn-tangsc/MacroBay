import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createCalendarValueRevisionInventoryStateStore } from './macroCalendarValueRevisionInventoryState'
import { ensureCalendarValueRevisionTable, inspectCalendarValueRevisions } from './marketCalendarValueRevisionAudit'

/**
 * **值修订表清点不许每次扫全表**（Chief 2026-12-10）。
 *
 * 这张表 177 万行，整表 `count(*)` 每次启动两秒多，而它只是一句账（日志实测
 * rows: 1,775,038 → 1,775,129）。改成：给了上一次的结论就只数**水位之后的新行**，
 * 上次条数加上去；没给水位、或水位不可信，才回到整表数。
 *
 * 红证：把增量那一支删掉（一律走整表 count）→ 第一条用例的 mode 会变成 full。
 */
const insert = (database: DatabaseSync, observedAt: string, metricKey: string): void => {
  database.prepare(`insert or ignore into mi_calendar_value_revisions
    (country_code, metric_key, period_key, first_scheduled_date, field, value_before, value_after, decision,
     provider_id, source_event_id, parser_version, observed_at, incoming_hash)
    values ('USA', ?, '2026-11', '2026-11-10', 'actual', null, '3.7', 'write', 'narwhal', ?, 'v1', ?, 'h')`)
    .run(metricKey, `evt-${metricKey}-${observedAt}`, observedAt)
}

const seeded = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  ensureCalendarValueRevisionTable(database)
  insert(database, '2026-11-10T12:31:00.000Z', 'US.CPI.NSA.YOY')
  insert(database, '2026-11-11T12:31:00.000Z', 'US.PPI.NSA.YOY')
  return database
}

describe('值修订表清点：整表数只在没有水位时做', () => {
  it('第一次（没有水位）：整表数，mode=full；给了上一次结论就只数水位之后的新行', () => {
    const database = seeded()
    const first = inspectCalendarValueRevisions(database)
    expect(first).toMatchObject({ rows: 2, newRows: 2, mode: 'full', since: null,
      latestObservedAt: '2026-11-11T12:31:00.000Z' })

    // 之后表里又多了两条：增量只数这两条，总数 = 上次条数 + 2。
    insert(database, '2026-11-12T12:31:00.000Z', 'US.CPI.NSA.YOY')
    insert(database, '2026-11-13T12:31:00.000Z', 'US.PPI.NSA.YOY')
    const second = inspectCalendarValueRevisions(database, {
      previous: { rows: first.rows, latestObservedAt: first.latestObservedAt }
    })
    expect(second).toMatchObject({ rows: 4, newRows: 2, mode: 'incremental', since: '2026-11-11T12:31:00.000Z',
      latestObservedAt: '2026-11-13T12:31:00.000Z' })

    // 没有新行时：新增 0，总数不变（静置时这条查询是毫秒级）。
    const third = inspectCalendarValueRevisions(database, {
      previous: { rows: second.rows, latestObservedAt: second.latestObservedAt }
    })
    expect(third).toMatchObject({ rows: 4, newRows: 0, mode: 'incremental' })
  })

  it('水位比库里的最新一条还新（库被换过/清过）：回到整表数，不写一个更小的假账', () => {
    const database = seeded()
    const inventory = inspectCalendarValueRevisions(database, {
      previous: { rows: 9_999, latestObservedAt: '2026-12-09T00:00:00.000Z' }
    })
    expect(inventory).toMatchObject({ rows: 2, newRows: 2, mode: 'full', since: null })
  })

  it('水位不是规范瞬时：不拿它当水位，整表数', () => {
    const database = seeded()
    expect(inspectCalendarValueRevisions(database, {
      previous: { rows: 2, latestObservedAt: '2026-11-11 12:31' }
    })).toMatchObject({ mode: 'full', rows: 2 })
  })
})

describe('清点水位的落盘：读不回来就当没有', () => {
  it('写进去能读回来；文件坏了/版本不符一律 undefined（下次整表数）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-inventory-'))
    const path = join(dir, 'macro-calendar-value-revisions-inventory.json')
    const store = createCalendarValueRevisionInventoryStateStore(path)
    expect(store.read()).toBeUndefined()
    store.write({ rows: 1_775_129, latestObservedAt: '2026-12-09T14:38:18.957Z' })
    expect(store.read()).toEqual({ rows: 1_775_129, latestObservedAt: '2026-12-09T14:38:18.957Z' })

    writeFileSync(path, 'not json')
    expect(store.read()).toBeUndefined()
    writeFileSync(path, JSON.stringify({ version: 99, rows: 1, latestObservedAt: null }))
    expect(store.read()).toBeUndefined()
    writeFileSync(path, JSON.stringify({ version: 1, rows: 'many', latestObservedAt: null }))
    expect(store.read()).toBeUndefined()
  })
})
