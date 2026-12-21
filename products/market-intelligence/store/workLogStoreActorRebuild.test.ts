import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { zodiacActorKeys } from '@products/market-intelligence/catalogs/zodiacActorKeys'
import { createWorkLogStore } from '@platform/agent-hall'

/**
 * 老库的 CHECK 是**建表那一刻固化**的：契约里加了 `chief`（小道童的自测上报）不会改到已经建好的表，
 * 于是写那一行必报 `CHECK constraint failed: actor_key IN ('zodiac-rat',…)`（2026-12-13 真机日志）。
 *
 * 这里守两件事（`2e3707ef6` 的判据）：
 * 1. 用「只有 12 只生肖」的旧表建库 → 初始化必须把表重建，`chief` 能写进去；
 * 2. 重建**不丢历史、不动 seq**；多出来的 chief 记录不改变 12 格的数量（12 格只认生肖）。
 */
const oldTableSql = (): string => `CREATE TABLE "${workLogPolicy.table}" (
  seq                    INTEGER PRIMARY KEY AUTOINCREMENT,
  id                     TEXT    NOT NULL UNIQUE,
  work_key               TEXT    NOT NULL,
  revision               INTEGER NOT NULL CHECK (revision >= 1),
  schema_version         INTEGER NOT NULL,
  payload_schema_version INTEGER NOT NULL,
  occurred_at            TEXT    NOT NULL,
  recorded_at            TEXT    NOT NULL,
  event_kind             TEXT    NOT NULL CHECK (event_kind IN ('rule-trigger','ai-action','web-backfill')),
  status                 TEXT    NOT NULL CHECK (
                           (event_kind = 'rule-trigger' AND status IN ('queued','skipped','recorded'))
                        OR (event_kind = 'ai-action'    AND status IN ('running','succeeded','failed','refused','abandoned'))
                        OR (event_kind = 'web-backfill' AND status IN ('succeeded','failed'))),
  actor_key              TEXT    NOT NULL CHECK (actor_key IN (${zodiacActorKeys.map((key) => `'${key}'`).join(',')})),
  module_id              TEXT,
  trigger_rule_id        TEXT,
  title_key              TEXT    NOT NULL,
  title_params_json      TEXT    NOT NULL DEFAULT '{}',
  detail_ref_json        TEXT    NOT NULL DEFAULT '{}',
  payload_json           TEXT    NOT NULL DEFAULT '{}'
)`

/** 旧库里先放满 12 只各一行（重建后这 12 行必须原样还在，seq 不变）。 */
function seedOldDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(oldTableSql())
  zodiacActorKeys.forEach((actorKey, index) => {
    db.prepare(`INSERT INTO ${workLogPolicy.table}
      (id, work_key, revision, schema_version, payload_schema_version, occurred_at, recorded_at,
       event_kind, status, actor_key, title_key)
      VALUES (?, ?, 1, 1, 1, ?, ?, 'ai-action', 'succeeded', ?, ?)`)
      .run(`run:old-${String(index)}:1`, `run:old-${String(index)}`, '2026-12-09T05:00:00.000Z', '2026-12-09T05:00:00.000Z', actorKey, 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction')
  })
  return db
}

const tableSqlOf = (db: DatabaseSync): string =>
  String((db.prepare("select sql from sqlite_schema where type = 'table' and name = ?").get(workLogPolicy.table) as Record<string, unknown>).sql)

describe('agent_hall_work_log：老库缺 chief 时重建表', () => {
  it('只有 12 只生肖的旧表 → 初始化重建，chief 能写进去，12 格数量不变', () => {
    const db = seedOldDatabase()
    expect(tableSqlOf(db)).not.toContain("'chief'")

    const store = createWorkLogStore(db)
    expect(tableSqlOf(db)).toContain("'chief'")

    const at = '2026-12-13T05:00:00.000Z'
    store.appendWorkLog({
      workKey: 'selftest:测试 · 二人接龙 · 12:00',
      revision: 1,
      actorKey: 'chief',
      eventKind: 'work',
      status: 'succeeded',
      occurredAt: at,
      recordedAt: at,
      titleKey: 'workLog.hall.chiefSelfTest',
      titleParams: { object: '测试 · 二人接龙 · 12:00' },
      payload: { ok: true }
    })

    // 重建不丢历史：12 行原样在，seq 仍是 1..12，新行接在后面。
    const rows = db.prepare(`select seq, actor_key from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(13)
    expect(rows.slice(0, 12).map((row) => row.actor_key)).toEqual([...zodiacActorKeys])
    expect(rows.slice(0, 12).map((row) => row.seq)).toEqual(Array.from({ length: 12 }, (_, index) => index + 1))
    expect(rows[12]!.actor_key).toBe('chief')

    // 12 格只认生肖：多一条 chief 不影响。
    const zodiacCount = (db.prepare(`select count(*) as n from ${workLogPolicy.table} where actor_key in (${zodiacActorKeys.map((key) => `'${key}'`).join(',')})`).get() as Record<string, unknown>).n
    expect(zodiacCount).toBe(12)
  })

  it('表里已有 chief 时不重建（重复构造幂等，seq 不回退）', () => {
    const db = seedOldDatabase()
    const store = createWorkLogStore(db)
    const at = '2026-12-13T05:00:00.000Z'
    store.appendWorkLog({
      workKey: 'selftest:re-open',
      revision: 1,
      actorKey: 'chief',
      eventKind: 'work',
      status: 'succeeded',
      occurredAt: at,
      recordedAt: at,
      titleKey: 'workLog.hall.chiefSelfTest',
      titleParams: {},
      payload: {}
    })
    const before = db.prepare(`select sql from sqlite_schema where type = 'table' and name = ?`).get(workLogPolicy.table) as Record<string, unknown>

    createWorkLogStore(db)
    const after = db.prepare(`select sql from sqlite_schema where type = 'table' and name = ?`).get(workLogPolicy.table) as Record<string, unknown>
    expect(after.sql).toBe(before.sql)
    const maxSeq = (db.prepare(`select max(seq) as n from ${workLogPolicy.table}`).get() as Record<string, unknown>).n
    expect(maxSeq).toBe(13)
  })
})
