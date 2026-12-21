import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogWritePoints } from '@platform/agent-hall'
import { createWorkLogStore } from '@platform/agent-hall'

/**
 * 殿行展开读正文（用户 2026-12-11）：殿行在**分析库**、解读表在**日历库**。
 * 读口由装配根注入跨库解析（`setInterpretationBodyReader`），reader 不自己开库。
 */
function analysisDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  createWorkLogStore(database)
  return database
}

function calendarDatabase(text: string | null): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table mi_macro_calendar_event_interpretation (
    event_key text not null, data_key text not null, locale text not null, state text not null,
    text text, model_ref text, generated_at text not null, snapshot_hash text not null,
    evidence_scope_json text not null, failure_code text, primary key (event_key, data_key, locale))`)
  if (text !== null) {
    database.prepare(`insert into mi_macro_calendar_event_interpretation
      values ('uuid-a','k1','zh-CN','ready',?,'deepseek/deepseek-flash','2026-12-10T20:50:15.422Z','h','[]',null)`)
      .run(text)
  }
  return database
}

const resolverOf = (calendar: DatabaseSync) => (detailRef: Readonly<Record<string, unknown>>): string | undefined => {
  const eventKey = detailRef.interpretationEventKey
  const dataKey = detailRef.dataKey
  if (typeof eventKey !== 'string' || typeof dataKey !== 'string') return undefined
  const row = calendar.prepare(
    'select text from mi_macro_calendar_event_interpretation where event_key = ? and data_key = ? limit 1'
  ).get(eventKey, dataKey) as { text: string | null } | undefined
  return typeof row?.text === 'string' ? row.text : undefined
}

describe('殿行正文：跨库读口', () => {
  it('殿行在分析库、正文在日历库 → detail() 带正文', () => {
    const analysis = analysisDatabase()
    const calendar = calendarDatabase('美国11月CPI同比为3.7%。')
    const store = createWorkLogStore(analysis)
    createWorkLogWritePoints({ database: analysis, workLog: store }).interpretationRecorded({
      eventKey: 'uuid-a', dataKey: 'k1', occurredAt: '2026-12-10T20:50:15.422Z'
    })
    store.setInterpretationBodyReader?.(resolverOf(calendar))
    expect(store.detail('interpretation:uuid-a').body).toEqual({ text: '美国11月CPI同比为3.7%。' })
    analysis.close()
    calendar.close()
  })

  it('日历库找不到那一行 → 不给 body 字段（不是空串）', () => {
    const analysis = analysisDatabase()
    const calendar = calendarDatabase(null)
    const store = createWorkLogStore(analysis)
    createWorkLogWritePoints({ database: analysis, workLog: store }).interpretationRecorded({
      eventKey: 'uuid-a', dataKey: 'k1', occurredAt: '2026-12-10T20:50:15.422Z'
    })
    store.setInterpretationBodyReader?.(resolverOf(calendar))
    expect(store.detail('interpretation:uuid-a')).not.toHaveProperty('body')
    analysis.close()
    calendar.close()
  })

  it('其它 kind 的 detail 不受影响（没有 table 指针就不解析、也不报错）', () => {
    const analysis = analysisDatabase()
    const calendar = calendarDatabase('x')
    const store = createWorkLogStore(analysis)
    createWorkLogWritePoints({ database: analysis, workLog: store }).webBackfillRecorded({
      action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11', occurredAt: '2026-12-10T20:37:49.864Z', state: 'done'
    })
    store.setInterpretationBodyReader?.(resolverOf(calendar))
    const detail = store.detail('web-backfill:consensus:US|US.CPI.NSA.YOY|2026-11')
    expect(detail.bodyState).toBe('ok')
    expect(detail).not.toHaveProperty('body')
    analysis.close()
    calendar.close()
  })
})

/**
 * 老库迁移（2026-12-11 真机）：分析库的 agent_hall_work_log 有 abandoned、却没有 web-backfill，
 * 于是 W7 每一笔都撞 CHECK constraint failed、殿里取证行永远是 0。打开时按 sqlite_master 判据重建。
 */
describe('老库补齐 web-backfill', () => {
  it('旧表（无 web-backfill）→ 打开后可写 W7 行，且旧行还在', () => {
    const database = new DatabaseSync(':memory:')
    database.exec(`create table agent_hall_work_log (
      seq integer primary key autoincrement, id text not null unique, work_key text not null,
      revision integer not null, schema_version integer not null, payload_schema_version integer not null,
      occurred_at text not null, recorded_at text not null,
      event_kind text not null check (event_kind in ('rule-trigger','ai-action')),
      status text not null, actor_key text not null, module_id text, trigger_rule_id text,
      title_key text not null, title_params_json text not null default '{}',
      detail_ref_json text not null default '{}', payload_json text not null default '{}')`)
    database.prepare(`insert into agent_hall_work_log (id, work_key, revision, schema_version, payload_schema_version,
      occurred_at, recorded_at, event_kind, status, actor_key, title_key)
      values ('old:1','old',1,1,1,'2026-12-10T00:00:00.000Z','2026-12-10T00:00:00.000Z',
        'ai-action','succeeded','zodiac-ox','pages.intelligence.portal.dashboard.workLog.title.ox.aiAction')`).run()
    const store = createWorkLogStore(database)
    expect(createWorkLogWritePoints({ database, workLog: store }).webBackfillRecorded({
      action: 'release-time', objectKey: 'k', occurredAt: '2026-12-11T00:00:00.000Z', state: 'failed',
      reasonCode: 'not-found'
    })).toBe(true)
    const kinds = database.prepare('select event_kind from agent_hall_work_log order by seq').all() as Array<{ event_kind: string }>
    expect(kinds.map((row) => row.event_kind)).toEqual(['ai-action', 'work'])
    database.close()
  })
})
