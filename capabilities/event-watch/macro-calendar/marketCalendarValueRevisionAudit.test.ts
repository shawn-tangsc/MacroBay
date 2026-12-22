import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import { ensureCalendarStandardTables } from './marketCalendarStandardTable'
import { calendarValueRevisionMismatches, recordCalendarValueRevision, readCalendarValueRevisions }
  from './marketCalendarValueRevisionAudit'

/**
 * 来源审计（31 号文档 §3）：谁在什么时候把这一格从 A 改成 B，或者拒绝改。
 * 两条最容易翻车的：**value_before 必须取 upsert 之前的旧值**、**keep:* 的守卫要另判**。
 */
const key = { countryCode: 'US', metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-10', firstScheduledDate: '2026-11-01' }
const write = (database: DatabaseSync, actual: string, providerId: string, observedAt: string) =>
  dualWriteMeasureRows(database, { providerId, parserVersion: 'v1', observedAt, rows: [{
    countryCode: 'US', metricKey: key.metricKey, periodKey: key.periodKey, scheduledDate: key.firstScheduledDate,
    sourceEventId: `x-${providerId}-${observedAt}`, actual, status: 'published' as const
  }] })
const audit = (database: DatabaseSync) => readCalendarValueRevisions(database, key)
const count = (database: DatabaseSync, sql: string) => Number((database.prepare(sql).get() as { n: number }).n)

function setup(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  return database
}

describe('来源审计', () => {
  it('改值写一行、value_before 是旧值；幂等重写同一值 0 行', () => {
    const database = setup()
    write(database, '1.0', '0xrouter', '2026-11-19T01:00:00.000Z')
    expect(audit(database).revisions).toHaveLength(1)
    expect(audit(database).revisions[0]).toMatchObject({ field: 'actual', valueBefore: null, valueAfter: '1.0', decision: 'write' })
    // 第二个来源改成 2.0：再写一行，before 必须是 1.0（**不是刚写进去的 2.0**）。
    write(database, '2.0', 'narwhal', '2026-11-19T02:00:00.000Z')
    const revisions = audit(database).revisions
    expect(revisions).toHaveLength(2)
    expect(revisions[0]).toMatchObject({ valueBefore: '1.0', valueAfter: '2.0', providerId: 'narwhal' })
    expect(audit(database).updatedAt).toBe('2026-11-19T02:00:00.000Z')
    // 幂等重写同一值：不新增。
    write(database, '2.0', 'narwhal', '2026-11-19T03:00:00.000Z')
    expect(audit(database).revisions).toHaveLength(2)
  })

  it('拒绝覆盖写一行：value_after 为 NULL，当前值仍是旧值，守卫不误报', () => {
    const database = setup()
    write(database, '3.5', '0xrouter', '2026-11-19T01:00:00.000Z')
    // 未发布却带 0 → 占位，拒绝覆盖（keep:placeholder-zero）。
    dualWriteMeasureRows(database, { providerId: 'narwhal', parserVersion: 'v1', observedAt: '2026-11-19T02:00:00.000Z',
      rows: [{ countryCode: 'US', metricKey: key.metricKey, periodKey: key.periodKey, scheduledDate: key.firstScheduledDate,
        sourceEventId: 'x-zero', actual: '0', status: 'scheduled' as const }] })
    const keep = audit(database).revisions.find((row) => row.decision === 'keep:placeholder-zero')
    expect(keep).toMatchObject({ valueBefore: '3.5', valueAfter: null })
    // 「更新于」只取 decision='write' 的最后一行，keep 不参与。
    expect(audit(database).updatedAt).toBe('2026-11-19T01:00:00.000Z')
    expect(calendarValueRevisionMismatches(database)).toBe(0)
  })

  it('没有审计记录的期次是「未记录」，不拿标准表更新时间冒充', () => {
    const database = setup()
    expect(audit(database)).toMatchObject({ state: 'not-recorded', updatedAt: null, revisions: [] })
  })

  /**
   * **同一格连采 10 轮只增 1 行**（用户 / Chief 2026-12-09：没有变化的采集不是一次修订）。
   * 真库形态：同一格每轮回放同一个值，每轮都新增一行。
   * 红证：去掉「与上一条比」那段 → 10 轮变成 10 行。
   *
   * 口径变更（2026-12-10）：以前这里用两条源内身份（中英）轮着写，考的是同一件事；现在
   * 「同一来源 + 同一(国家,码,期次) + 值一致」在更前一层就被判成 `duplicate` 停靠、根本走不到
   * 合并路径（`marketCalendarStandardDualWrite.test.ts` ①②③），所以这里用同一个源内身份回放，
   * 才仍然考得住这张表的去重与 `last_seen_at`。
   */
  it('同一格同值连采 10 轮：只增 1 行，最后看到的时间推进到第 10 轮', () => {
    const database = setup()
    for (let round = 0; round < 10; round += 1) {
      dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'backfill-from-observations-v1',
        observedAt: `2026-11-19T0${round}:00:00.000Z`,
        rows: [{ countryCode: 'US', metricKey: key.metricKey, periodKey: key.periodKey,
          scheduledDate: key.firstScheduledDate, sourceEventId: 'x-en',
          actual: '1.0', status: 'published' as const }] })
    }
    expect(count(database, 'select count(*) n from mi_calendar_value_revisions')).toBe(1)
    // 同一状态重复看到：不新增行，只把 last_seen_at 推到最后一轮
    const row = database.prepare(`select observed_at, last_seen_at from mi_calendar_value_revisions`).get() as
      { observed_at: string; last_seen_at: string }
    expect(row.observed_at).toBe('2026-11-19T00:00:00.000Z')
    expect(row.last_seen_at).toBe('2026-11-19T09:00:00.000Z')
  })

  /**
   * 值真的变了：照常新增一行（不许把真变化吞掉）。红证：只比 decision 不比 value_after → 1 行。
   */
  it('值真的变了照常新增；再回到同一个值又是一行', () => {
    const database = setup()
    write(database, '1.0', '0xrouter', '2026-11-19T01:00:00.000Z')
    write(database, '2.0', '0xrouter', '2026-11-19T02:00:00.000Z')
    write(database, '1.0', '0xrouter', '2026-11-19T03:00:00.000Z')
    expect(count(database, 'select count(*) n from mi_calendar_value_revisions')).toBe(3)
  })

  /**
   * 冲突是审计事实，**不参与去重**：同一格连续两次同样的冲突也要各留一行。
   * 红证：把 conflict 也纳进去重 → 只剩 1 行。
   */
  it('conflict:cross-source 不去重：同样的冲突连记两次就是两行', () => {
    const database = setup()
    const conflict = (observedAt: string) => recordCalendarValueRevision(database, {
      countryCode: 'US', metricKey: key.metricKey, periodKey: key.periodKey, firstScheduledDate: key.firstScheduledDate,
      field: 'actual', valueBefore: null, valueAfter: '1.0', decision: 'conflict:cross-source',
      providerId: '0xrouter', sourceEventId: 'x-conflict', parserVersion: 'v1', observedAt,
      incomingHash: `hash-${observedAt}`
    })
    expect(conflict('2026-11-19T01:00:00.000Z')).toBe(true)
    expect(conflict('2026-11-19T02:00:00.000Z')).toBe(true)
    expect(count(database, `select count(*) n from mi_calendar_value_revisions where decision='conflict:cross-source'`))
      .toBe(2)
  })

  it('绕过合并路径直接改值 → 守卫报红（审计与当前值不一致）', () => {
    const database = setup()
    write(database, '1.0', '0xrouter', '2026-11-19T01:00:00.000Z')
    expect(calendarValueRevisionMismatches(database)).toBe(0)
    database.prepare(`update mi_calendar_events set values_json='{"actual":"9.9"}'`).run()
    expect(calendarValueRevisionMismatches(database)).toBe(1)
    expect(count(database, 'select count(*) n from mi_calendar_value_revisions')).toBe(1)
  })
})
