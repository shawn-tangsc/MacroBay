import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { ensureCalendarValueRevisionTable } from './marketCalendarValueRevisionAudit'
import {
  calendarRevisionRetentionPolicy, ensureCalendarRevisionArchiveTable, readArchivedRevisions,
  runCalendarRevisionRetention, type CalendarRevisionArchiveIo
} from './marketCalendarRevisionRetention'

/**
 * **值修订的归档 + 保留**（用户 2026-12-09 拍板、Chief 定口径）：先归档、验过再删。
 *
 * 五条判据（a–e）逐条一条用例；红证写在每条里（改坏哪一处会让它红）。
 */
const now = new Date('2026-12-09T00:00:00.000Z')
const fresh = '2026-11-20T00:00:00.000Z'
const directories: string[] = []
afterEach(() => { directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })) })

function directory(): string {
  const created = mkdtempSync(join(tmpdir(), 'mc-revision-archive-'))
  directories.push(created)
  return created
}

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  ensureCalendarValueRevisionTable(db)
  return db
}

/** 一行修订：`observedAt` 决定它会不会被归档；每格最新那条由 `latest` 造。 */
function revision(db: DatabaseSync, input: Readonly<{
  metricKey: string; field?: 'actual' | 'previous' | 'consensus'; observedAt: string
  valueAfter?: string; sourceEventId?: string
}>): void {
  db.prepare(`insert into mi_calendar_value_revisions
    (country_code, metric_key, period_key, first_scheduled_date, field, value_before, value_after, decision,
     provider_id, source_event_id, parser_version, observed_at, incoming_hash)
    values ('US', ?, '2026-09', '2026-09-30', ?, null, ?, 'write', '0xrouter', ?, 'test-v1', ?, ?)`)
    .run(input.metricKey, input.field ?? 'actual', input.valueAfter ?? '1.0%',
      input.sourceEventId ?? `event-${input.metricKey}`, input.observedAt, `hash-${input.observedAt}`)
}

const hotRows = (db: DatabaseSync): number =>
  (db.prepare('select count(*) n from mi_calendar_value_revisions').get() as { n: number }).n

const archivedPayloads = (db: DatabaseSync): Array<{ month: string; part: number; file_ref: string; rows: number }> =>
  db.prepare(`select month, part, file_ref, rows from ${calendarRevisionRetentionPolicy.archiveTable} order by month, part`)
    .all() as Array<{ month: string; part: number; file_ref: string; rows: number }>

describe('值修订归档与保留', () => {
  it('a 91 天前的 3 条：归档文件恰好 3 条、热表 0 条、索引 1 个月份', async () => {
    const db = database()
    const dir = directory()
    for (const code of ['US.CPI.NSA.YOY', 'US.PPI.NSA.YOY', 'US.CORE_CPI.NSA.YOY']) {
      revision(db, { metricKey: code, observedAt: '2026-09-01T00:00:00.000Z' })
      revision(db, { metricKey: code, observedAt: fresh })
    }
    expect(hotRows(db)).toBe(6)
    const report = await runCalendarRevisionRetention(db, { directory: dir, now })
    expect(report.failed).toBeUndefined()
    expect(report.deleted).toBe(3)
    expect(archivedPayloads(db)).toHaveLength(1)
    expect(archivedPayloads(db)[0]).toMatchObject({ month: '2026-09', part: 0, rows: 3 })
    // 热表只剩每格最新那 3 条
    expect(hotRows(db)).toBe(3)
    const file = readFileSync(join(dir, archivedPayloads(db)[0]!.file_ref), 'utf8')
    expect(file.split('\n')).toHaveLength(3)
    db.close()
  })

  it('b 每格最新那条永远不进归档（即使它自己已经比窗口还老）', async () => {
    const db = database()
    const dir = directory()
    // 两条都老过窗口：最新那条（2026-08-01）是这一格现在的值，它必须留住。
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: '2026-07-01T00:00:00.000Z' })
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: '2026-08-01T00:00:00.000Z', valueAfter: '3.1%' })
    await runCalendarRevisionRetention(db, { directory: dir, now })
    expect(hotRows(db)).toBe(1)
    // 归档里没有最新那条的 observed_at（它是 3.1%）
    const archived = readArchivedRevisions(db, { directory: dir, month: '2026-07' })
    expect(archived.state).toBe('found')
    if (archived.state !== 'found') throw new Error('unreachable')
    expect(archived.rows).toHaveLength(1)
    expect(archived.rows.map((row) => (row as { observedAt: string }).observedAt))
      .toEqual(['2026-07-01T00:00:00.000Z'])
    // 最新那条还在热表里，且值没变
    expect(db.prepare(`select value_after from mi_calendar_value_revisions where observed_at = ?`)
      .get('2026-08-01T00:00:00.000Z')).toMatchObject({ value_after: '3.1%' })
    db.close()
  })

  it('c 归档写入失败 → 一条都不删，原因具名（红证：不看写入结果直接删 → 删了但没归档）', async () => {
    const db = database()
    const dir = directory()
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: '2026-09-01T00:00:00.000Z' })
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: fresh })
    const io: CalendarRevisionArchiveIo = {
      write: () => ({ state: 'failed', reason: 'verify-failed' }),
      read: () => ({ state: 'missing' })
    }
    const report = await runCalendarRevisionRetention(db, { directory: dir, now, io })
    expect(report).toMatchObject({ deleted: 0, rounds: 0, failed: { month: '2026-09', reason: 'archive-write-failed' } })
    expect(hotRows(db)).toBe(2)
    expect(archivedPayloads(db)).toHaveLength(0)
    db.close()
  })

  it('d 归档文件行数不符 → 同样不删（红证：不校验行数 → 少了一条的归档也算成功）', async () => {
    const db = database()
    const dir = directory()
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: '2026-09-01T00:00:00.000Z' })
    revision(db, { metricKey: 'US.PPI.NSA.YOY', observedAt: '2026-09-01T00:00:00.000Z' })
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: fresh })
    revision(db, { metricKey: 'US.PPI.NSA.YOY', observedAt: fresh })
    const io: CalendarRevisionArchiveIo = {
      write: (input) => ({ state: 'written', fileRef: `${input.expectedHash}.bin` }),
      // 声称写成功，但读回来少一行
      read: (input) => ({ state: 'found', body: JSON.stringify({ observedAt: '2026-09-01T00:00:00.000Z' }) })
    }
    const report = await runCalendarRevisionRetention(db, { directory: dir, now, io })
    expect(report).toMatchObject({ deleted: 0, failed: { reason: 'row-count-mismatch' } })
    expect(hotRows(db)).toBe(4)
    expect(archivedPayloads(db)).toHaveLength(0)
    db.close()
  })

  it('e 积压超预算 → remaining 有值，删的行数 + 剩余 = 本次应删总数', async () => {
    const db = database()
    const dir = directory()
    for (let index = 0; index < 1200; index += 1) {
      const code = `US.METRIC_${index}.NONE.MOM`
      revision(db, { metricKey: code, observedAt: '2026-09-01T00:00:00.000Z', sourceEventId: `old-${index}` })
      revision(db, { metricKey: code, observedAt: fresh, sourceEventId: `new-${index}` })
    }
    const report = await runCalendarRevisionRetention(db, { directory: dir, now, maximumBatches: 1, batchSize: 500 })
    expect(report.deleted).toBe(500)
    expect(report.remaining).toBe(700)
    expect(report.deleted + (report.remaining ?? 0)).toBe(1200)
    expect(hotRows(db)).toBe(1200 + 700)
    db.close()
  })

  it('空库 / 没有旧行：一条不删、不报错、不写 remaining', async () => {
    const db = database()
    const dir = directory()
    const report = await runCalendarRevisionRetention(db, { directory: dir, now })
    expect(report).toMatchObject({ archived: [], deleted: 0, rounds: 0 })
    expect(report.remaining).toBeUndefined()
    expect(report.failed).toBeUndefined()
    expect(archivedPayloads(db)).toHaveLength(0)
    db.close()
  })

  it('归档能读回：按月拼回原始行（归档了就要能取回）', async () => {
    const db = database()
    const dir = directory()
    ensureCalendarRevisionArchiveTable(db)
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: '2026-09-01T00:00:00.000Z', valueAfter: '3.1%' })
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: fresh })
    await runCalendarRevisionRetention(db, { directory: dir, now })
    const archived = readArchivedRevisions(db, { directory: dir, month: '2026-09' })
    expect(archived.state).toBe('found')
    if (archived.state !== 'found') throw new Error('unreachable')
    expect(archived.rows[0]).toMatchObject({
      countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-09', field: 'actual',
      valueAfter: '3.1%', observedAt: '2026-09-01T00:00:00.000Z', providerId: '0xrouter'
    })
    // 没有归档过的月份：明确「没有」，不是空数组
    expect(readArchivedRevisions(db, { directory: dir, month: '2026-08' })).toEqual({ state: 'missing' })
    db.close()
  })
})
