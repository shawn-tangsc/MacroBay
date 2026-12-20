import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { configureWorkRecordRuntime } from '@platform/agent-hall'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'
import type { WorkRecordStorePort } from '@platform/agent-hall'
import { backfillInterpretationHallRows, eventWatchWorkLogWritePoints } from '@capabilities/event-watch'

/**
 * 殿里缺的解读行（用户 2026-12-11）：**写一处读另一处**导致 8 行解读全在日历库、
 * 殿读的分析库里 0 行。补写必须能从现状重算，且幂等。
 *
 * 能力测试用平台 `WorkRecordStorePort` 的内存替身接住 W8 写点，不 import 产品工作记录存储装配。
 */
type StoredRow = Readonly<{ workKey: string; occurredAt: string }>

function installStore(): StoredRow[] {
  const rows: StoredRow[] = []
  const store: WorkRecordStorePort = {
    latestOf: () => undefined,
    append: (input) => {
      rows.push({ workKey: input.workKey, occurredAt: input.occurredAt })
      return rows.length
    },
    hasRowAt: (workKey, occurredAt) => rows.some(row => row.workKey === workKey && row.occurredAt === occurredAt),
    hasTerminalRow: () => false,
    transaction: run => run()
  }
  configureWorkRecordRuntime(store)
  return rows
}

function readDatabase(): DatabaseSync {
  const read = new DatabaseSync(':memory:')
  read.exec(`create table mi_macro_calendar_event_interpretation (
    event_key text not null, data_key text not null, locale text not null, state text not null,
    text text, model_ref text, generated_at text not null, snapshot_hash text not null,
    evidence_scope_json text not null, failure_code text, primary key (event_key, data_key, locale))`)
  return read
}

function insertReady(read: DatabaseSync, eventKey: string, dataKey: string, at: string): void {
  read.prepare(`insert into mi_macro_calendar_event_interpretation
    values (?,?,'zh-CN','ready',?,'deepseek/deepseek-flash',?,'h','[]',null)`)
    .run(eventKey, dataKey, '正文', at)
}

afterEach(() => resetWorkRecordRuntimeForTests())

describe('解读的殿行补写', () => {
  it('ready 行在、殿里没有 → 补上；再跑一次 0 条（幂等）；只补 ready', () => {
    const rows = installStore()
    const read = readDatabase()
    insertReady(read, 'uuid-a', 'k1', '2026-12-10T20:50:15.422Z')
    insertReady(read, 'uuid-b', 'k2', '2026-12-10T21:00:24.867Z')
    read.prepare(`insert into mi_macro_calendar_event_interpretation
      values ('uuid-failed','k3','zh-CN','failed',NULL,NULL,'2026-12-10T21:10:00.000Z','h','[]','provider-error')`).run()
    const backfill = () => backfillInterpretationHallRows({ read, write: eventWatchWorkLogWritePoints })
    expect(backfill()).toEqual({ ready: 2, written: 2 })
    expect(rows.map((row) => row.workKey)).toEqual(['interpretation:uuid-a', 'interpretation:uuid-b'])
    expect(backfill()).toEqual({ ready: 2, written: 0 })
    read.close()
  })
})
