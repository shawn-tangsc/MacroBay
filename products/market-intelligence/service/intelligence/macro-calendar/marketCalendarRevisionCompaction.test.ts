import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarValueRevisionTable } from './marketCalendarValueRevisionAudit'
import { payloadHash, writeVerifiedPayload } from '../storage/contentAddressedPayloads'
import { ensureCalendarRevisionArchiveTable, readArchivedRevisions } from './marketCalendarRevisionRetention'
import {
  calendarRevisionCompactionPolicy,
  compactCalendarRevisionRows,
  planCalendarRevisionCompaction
} from './marketCalendarRevisionCompaction'

/**
 * 存量压缩的判据（Chief 2026-12-09 定的 a–e）。
 *
 * 数据是构造的，但形状抄真库：**同一格每轮写一条一模一样的修订**，正是 177 万行的成因。
 * 三条格：纯重复 / 中间真变过 / 带冲突互指。压缩后每个数字都要对得上，任何一条删错都能红。
 */
function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  ensureCalendarValueRevisionTable(db)
  return db
}

let sequence = 0
function revision(db: DatabaseSync, input: Readonly<{
  metricKey: string
  observedAt: string
  valueAfter?: string | null
  decision?: string
  providerId?: string
  sourceEventId?: string
}>): void {
  sequence += 1
  db.prepare(`insert into mi_calendar_value_revisions
    (country_code, metric_key, period_key, first_scheduled_date, field, value_before, value_after, decision,
     provider_id, source_event_id, parser_version, observed_at, incoming_hash)
    values ('US', ?, '2026-09', '2026-09-30', 'actual', null, ?, ?, ?, ?, 'test-v1', ?, ?)`).run(
    input.metricKey, input.valueAfter === undefined ? '1.0%' : input.valueAfter, input.decision ?? 'write',
    input.providerId ?? '0xrouter', input.sourceEventId ?? `event-${sequence}`, input.observedAt, `hash-${sequence}`)
}

const rowCount = (db: DatabaseSync): number =>
  (db.prepare('select count(*) n from mi_calendar_value_revisions').get() as { n: number }).n

/** 纯重复 10 条 + 中间真变过 5 条 + 冲突两条夹着 3 条重复。合计 20 行，该留 9 行。 */
function seed(db: DatabaseSync): void {
  for (let index = 1; index <= 10; index += 1) {
    revision(db, { metricKey: 'US.CPI.NSA.YOY', observedAt: `2026-11-${String(index).padStart(2, '0')}T00:00:00.000Z` })
  }
  for (const [index, value] of ['1.0', '1.0', '2.0', '2.0', '2.0'].entries()) {
    revision(db, { metricKey: 'US.PPI.NSA.YOY', observedAt: `2026-11-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      valueAfter: value })
  }
  // 两条**相邻且同值同判定**的冲突行：没有「冲突永远留」这一条，第二条就会被当成重复记账删掉。
  revision(db, { metricKey: 'US.CORE.NSA.YOY', observedAt: '2026-11-02T00:00:00.000Z', valueAfter: '3.0%' })
  revision(db, { metricKey: 'US.CORE.NSA.YOY', observedAt: '2026-11-03T00:00:00.000Z', valueAfter: '3.0%' })
  revision(db, { metricKey: 'US.CORE.NSA.YOY', observedAt: '2026-11-04T00:00:00.000Z', valueAfter: '3.0%' })
  revision(db, { metricKey: 'US.CORE.NSA.YOY', observedAt: '2026-11-05T00:00:00.000Z', decision: 'conflict:cross-source',
    valueAfter: null, providerId: 'macro-calendar-bls', sourceEventId: 'conflict-a' })
  revision(db, { metricKey: 'US.CORE.NSA.YOY', observedAt: '2026-11-06T00:00:00.000Z', decision: 'conflict:cross-source',
    valueAfter: null, providerId: 'narwhal', sourceEventId: 'conflict-b' })
  revision(db, { metricKey: 'US.CORE.NSA.YOY', observedAt: '2026-11-07T00:00:00.000Z', valueAfter: '3.0%' })
}

function directory(): string {
  return mkdtempSync(join(tmpdir(), 'calendar-compaction-'))
}

const latestOf = (db: DatabaseSync, metricKey: string): unknown =>
  db.prepare(`select value_after, observed_at, provider_id from mi_calendar_value_revisions
    where metric_key = ? order by observed_at desc, provider_id desc limit 1`).get(metricKey)

const archivedRowsOf = (db: DatabaseSync, dir: string, month: string): number => {
  const read = readArchivedRevisions(db, { directory: dir, month })
  return read.state === 'found' ? read.rows.length : 0
}

describe('日历修订表存量压缩', () => {
  it('a 压缩后格数不变、每格最新一条仍是原来那条', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const cellsBefore = (db.prepare(`select count(*) n from (select distinct country_code, metric_key, period_key,
        first_scheduled_date, field from mi_calendar_value_revisions)`).get() as { n: number }).n
      const latestBefore = ['US.CPI.NSA.YOY', 'US.PPI.NSA.YOY', 'US.CORE.NSA.YOY']
        .map((metricKey) => [metricKey, latestOf(db, metricKey)] as const)

      const report = await compactCalendarRevisionRows(db, { directory: dir })
      expect(report.failed).toBeUndefined()

      const cellsAfter = (db.prepare(`select count(*) n from (select distinct country_code, metric_key, period_key,
        first_scheduled_date, field from mi_calendar_value_revisions)`).get() as { n: number }).n
      expect(cellsAfter).toBe(cellsBefore)
      for (const [metricKey, before] of latestBefore) expect(latestOf(db, metricKey)).toEqual(before)
      // 该留的行数：CPI 首行+最新 2、PPI 首行+变化+最新 3、
      // CORE 首行 + 两条冲突 + 冲突之后那行 4。合计 9。
      expect(report.keepRows).toBe(9)
      expect(report.rowsAfter).toBe(9)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('b 归档行数 + 保留行数 = 原行数，且逐格相等', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const report = await compactCalendarRevisionRows(db, { directory: dir })
      expect(report.failed).toBeUndefined()
      expect(report.totalRows).toBe(21)
      expect(report.deleted).toBe(12)
      expect(report.archived.reduce((sum, entry) => sum + entry.rows, 0)).toBe(12)
      expect(rowCount(db)).toBe(9)
      expect(archivedRowsOf(db, dir, '2026-11')).toBe(12)

      // 逐格：归档 + 热表 = 原数（构造时每格的条数是已知的）。
      const perCell = db.prepare(`select metric_key, count(*) n from mi_calendar_value_revisions
        group by metric_key order by metric_key`).all() as Array<{ metric_key: string; n: number }>
      const archived = readArchivedRevisions(db, { directory: dir, month: '2026-11' })
      expect(archived.state).toBe('found')
      const archivedCount = new Map<string, number>()
      if (archived.state === 'found') {
        for (const row of archived.rows as Array<{ metricKey: string }>) {
          archivedCount.set(row.metricKey, (archivedCount.get(row.metricKey) ?? 0) + 1)
        }
      }
      const originals: Record<string, number> = { 'US.CPI.NSA.YOY': 10, 'US.PPI.NSA.YOY': 5, 'US.CORE.NSA.YOY': 6 }
      for (const cell of perCell) {
        expect(cell.n + (archivedCount.get(cell.metric_key) ?? 0)).toBe(originals[cell.metric_key])
      }
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('c 冲突互指的行一条不少', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const before = db.prepare(`select provider_id, source_event_id, observed_at from mi_calendar_value_revisions
        where decision = 'conflict:cross-source' order by provider_id`).all()
      const report = await compactCalendarRevisionRows(db, { directory: dir })
      expect(report.failed).toBeUndefined()
      const after = db.prepare(`select provider_id, source_event_id, observed_at from mi_calendar_value_revisions
        where decision = 'conflict:cross-source' order by provider_id`).all()
      expect(after).toEqual(before)
      expect(after).toHaveLength(2)
      expect(report.conflicts).toBe(2)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('d 重跑一次：0 行新增归档、0 行新增删除', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const first = await compactCalendarRevisionRows(db, { directory: dir })
      expect(first.deleted).toBe(12)
      const archiveRowsAfterFirst = (db.prepare(
        `select count(*) n from ${calendarRevisionCompactionPolicy.archiveTable}`).get() as { n: number }).n

      const second = await compactCalendarRevisionRows(db, { directory: dir })
      expect(second.failed).toBeUndefined()
      expect(second.archived).toEqual([])
      expect(second.deleted).toBe(0)
      expect(second.rowsAfter).toBe(9)
      expect((db.prepare(`select count(*) n from ${calendarRevisionCompactionPolicy.archiveTable}`)
        .get() as { n: number }).n).toBe(archiveRowsAfterFirst)
      expect(rowCount(db)).toBe(9)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('e 归档写不进去：热表一行都不删，索引也不落', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const report = await compactCalendarRevisionRows(db, {
        directory: dir,
        io: {
          writeBytes: () => ({ state: 'failed', reason: 'verify-failed' }),
          readBytes: () => ({ state: 'missing' })
        }
      })
      expect(report.failed?.reason).toBe('archive-write-failed')
      expect(report.deleted).toBe(0)
      expect(rowCount(db)).toBe(21)
      // 归档表建了也没关系（那是保留期本来就有的表）；关键是**索引一行都没落**。
      expect((db.prepare(`select count(*) n from ${calendarRevisionCompactionPolicy.archiveTable}`)
        .get() as { n: number }).n).toBe(0)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('dryRun 只算不写：数对得上、热表与归档都不动', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const plan = planCalendarRevisionCompaction(db)
      expect(plan).toMatchObject({ totalRows: 21, keepRows: 9, deleteRows: 12, cells: 3, conflicts: 2 })
      const report = await compactCalendarRevisionRows(db, { directory: dir, dryRun: true })
      expect(report).toMatchObject({ totalRows: 21, keepRows: 21, deleted: 0, rowsAfter: 21 })
      expect(rowCount(db)).toBe(21)
      // dryRun 连表都不建：一个字节都没写。
      expect(db.prepare('select name from sqlite_master where name = ?')
        .get(calendarRevisionCompactionPolicy.archiveTable)).toBeUndefined()
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('归档压缩（gzip）', () => {
  it('a 压缩后逐载荷读回：解压出来就是写进去的明文，行数与字节数都对得上', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const report = await compactCalendarRevisionRows(db, { directory: dir })
      expect(report.failed).toBeUndefined()
      expect(report.archived.length).toBeGreaterThan(0)

      let archivedRows = 0
      for (const entry of report.archived) {
        expect(entry.fileRef.endsWith('.gz')).toBe(true)
        const stored = readFileSync(join(dir, entry.fileRef))
        // 文件名与索引里的哈希 = **压缩后字节**的 sha256。
        expect(createHash('sha256').update(stored).digest('hex')).toBe(entry.fileRef.slice(0, 64))
        expect(stored.byteLength).toBe(entry.storedBytes)
        expect(entry.storedBytes).toBeLessThan(entry.bytes) // 真压了，不是改个后缀

        const { gunzipSync } = await import('node:zlib')
        const body = gunzipSync(stored).toString('utf8')
        expect(Buffer.byteLength(body, 'utf8')).toBe(entry.bytes)
        const lines = body.split('\n')
        expect(lines.length).toBe(entry.rows)
        for (const line of lines) expect(() => JSON.parse(line)).not.toThrow()
        archivedRows += lines.length
      }
      expect(archivedRows).toBe(report.deleted)
      // 解压后的明文按同样规则再压一遍，必须落回同一个哈希（内容寻址不变）。
      const first = report.archived[0]!
      const firstBody = (await import('node:zlib')).gunzipSync(readFileSync(join(dir, first.fileRef))).toString('utf8')
      expect(createHash('sha256').update(gzipSync(Buffer.from(firstBody, 'utf8'))).digest('hex')).toBe(first.fileRef.slice(0, 64))
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('b 老格式（未压缩 .bin）载荷仍能读回', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      const report = await compactCalendarRevisionRows(db, { directory: dir })
      expect(report.failed).toBeUndefined()

      // 造一条老格式归档：明文 payload + 索引行（codec 缺省 → 'none'）。
      const body = JSON.stringify({ countryCode: 'US', metricKey: 'LEGACY', periodKey: '2026-01',
        firstScheduledDate: '2026-01-01', field: 'actual', valueAfter: '9.9%', decision: 'write',
        providerId: '0xrouter', sourceEventId: 'legacy-1', parserVersion: 'v1', observedAt: '2026-01-02T00:00:00.000Z',
        incomingHash: 'h' })
      const hash = payloadHash(body)
      const written = writeVerifiedPayload({ directory: dir, body, expectedHash: hash, temporarySequence: 99 })
      expect(written.state).not.toBe('failed')
      db.prepare(`insert into ${calendarRevisionCompactionPolicy.archiveTable}
        (month, part, payload_hash, file_ref, rows, bytes, archived_at, last_observed_at)
        values ('2026-01', 0, ?, ?, 1, ?, '2026-01-03T00:00:00.000Z', '2026-01-02T00:00:00.000Z')`)
        .run(hash, (written as { fileRef: string }).fileRef, Buffer.byteLength(body, 'utf8'))

      const read = readArchivedRevisions(db, { directory: dir, month: '2026-01' })
      expect(read.state).toBe('found')
      if (read.state === 'found') {
        expect(read.rows).toHaveLength(1)
        expect((read.rows[0] as { metricKey: string }).metricKey).toBe('LEGACY')
      }
      // 压缩那批也照样读得回来。
      expect(archivedRowsOf(db, dir, '2026-11')).toBe(12)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('c 幂等：同月重跑不重复归档、不覆盖已有 part', async () => {
    const db = database()
    const dir = directory()
    try {
      seed(db)
      ensureCalendarRevisionArchiveTable(db)
      // 同月已经有一条更早的归档（part 0）：压缩必须从 part 1 往后编，**绝不许覆盖它**。
      const legacyBody = JSON.stringify({ countryCode: 'US', metricKey: 'EARLIER', periodKey: '2026-11',
        firstScheduledDate: '2026-11-01', field: 'actual', valueAfter: '1%', decision: 'write',
        providerId: '0xrouter', sourceEventId: 'earlier-1', parserVersion: 'v1',
        observedAt: '2026-11-01T00:00:00.000Z', incomingHash: 'h' })
      const legacyHash = payloadHash(legacyBody)
      const legacyWritten = writeVerifiedPayload({ directory: dir, body: legacyBody, expectedHash: legacyHash,
        temporarySequence: 7 })
      expect(legacyWritten.state).not.toBe('failed')
      db.prepare(`insert into ${calendarRevisionCompactionPolicy.archiveTable}
        (month, part, payload_hash, file_ref, rows, bytes, archived_at, last_observed_at)
        values ('2026-11', 0, ?, ?, 1, ?, '2026-11-02T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`)
        .run(legacyHash, (legacyWritten as { fileRef: string }).fileRef, Buffer.byteLength(legacyBody, 'utf8'))

      const report = await compactCalendarRevisionRows(db, { directory: dir })
      expect(report.failed).toBeUndefined()
      expect(report.archived.every((entry) => entry.part >= 1)).toBe(true)
      const before = db.prepare(`select month, part, payload_hash, file_ref, rows, bytes, codec, stored_bytes
        from ${calendarRevisionCompactionPolicy.archiveTable} order by month, part`).all()
      expect(before.length).toBeGreaterThan(1)
      expect((before[0] as { payload_hash: string }).payload_hash).toBe(legacyHash)

      const second = await compactCalendarRevisionRows(db, { directory: dir })
      expect(second.archived).toEqual([])
      expect(second.deleted).toBe(0)
      const after = db.prepare(`select month, part, payload_hash, file_ref, rows, bytes, codec, stored_bytes
        from ${calendarRevisionCompactionPolicy.archiveTable} order by month, part`).all()
      expect(after).toEqual(before)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
